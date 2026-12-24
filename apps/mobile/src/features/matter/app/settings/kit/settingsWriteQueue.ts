import type {
  EnvironmentId,
  ProjectScopedServerSettingKey,
  ServerSettings,
  ServerSettingsPatch,
} from "@t3tools/contracts";
import { supportsSharedSettingsSync } from "@t3tools/client-runtime/state/shared-settings";

import {
  planMobileScopedSettingsClear,
  planMobileScopedSettingsPatch,
  type ScopedMobileSettingsTarget,
} from "../../../../settings/settings-scoped-server";

/**
 * How long a saved value stays up: the machine's new settings arrive on their own stream, sometimes
 * after its answer, and letting go at the answer could flash the old one.
 */
const SETTLE_MS = 1_000;

// Only servers with thread auto-settlement store these, so other targets get the rest of a patch.
const AUTO_SETTLE_SETTING_KEYS: ReadonlySet<string> = new Set([
  "sidebarAutoSettleOnMerge",
  "sidebarAutoSettleAfterDays",
  "autoResumeLimitedThreads",
  "snoozeLimitedThreads",
]);

interface SettingsWrite {
  readonly environmentId: EnvironmentId;
  readonly patch: ServerSettingsPatch;
}

interface SettingsChange {
  /** The page's targets, as one name: changes made for the same ones merge while they wait. */
  readonly key: string;
  /** The targets the change was made for, whatever the page shows once it is sent. */
  readonly targets: readonly ScopedMobileSettingsTarget[];
  readonly change:
    | { readonly patch: ServerSettingsPatch }
    | { readonly clear: readonly ProjectScopedServerSettingKey[] };
  readonly send: (
    targets: readonly ScopedMobileSettingsTarget[],
    writes: readonly SettingsWrite[],
  ) => Promise<boolean>;
}

const targetId = (target: ScopedMobileSettingsTarget) =>
  `${target.environment.environmentId}:${target.projectId}`;

export const settingsTargetsKey = (targets: readonly ScopedMobileSettingsTarget[]) =>
  targets.map(targetId).join(",");

function planSettingsChange(
  targets: readonly ScopedMobileSettingsTarget[],
  change: SettingsChange["change"],
): readonly SettingsWrite[] {
  if ("clear" in change) return planMobileScopedSettingsClear(targets, change.clear);
  const projects = targets.some((target) => target.projectId !== null);
  const capable = targets.filter((target) => supportsSharedSettingsSync(target.environment));
  const others = targets.filter((target) => !supportsSharedSettingsSync(target.environment));
  const othersPatch = Object.fromEntries(
    Object.entries(change.patch).filter(([key]) => !AUTO_SETTLE_SETTING_KEYS.has(key)),
  ) as ServerSettingsPatch;
  return [
    ...planMobileScopedSettingsPatch(capable, projects, change.patch),
    ...(Object.keys(othersPatch).length > 0
      ? planMobileScopedSettingsPatch(others, projects, othersPatch)
      : []),
  ];
}

/** The targets as a change will leave them, so a control moves on the tap and stays where it went. */
function withChange(
  targets: readonly ScopedMobileSettingsTarget[],
  change: SettingsChange["change"],
): readonly ScopedMobileSettingsTarget[] {
  if ("clear" in change) return targets;
  return targets.map((target) => ({
    ...target,
    settings: { ...target.settings, ...change.patch } as ServerSettings,
  }));
}

interface SettingsWritesView {
  /** What the targets of a key show while changes are on their way to them. */
  readonly shown: ReadonlyMap<string, readonly ScopedMobileSettingsTarget[]>;
  readonly pending: boolean;
}

const shares = (left: SettingsChange, right: SettingsChange) => {
  const ids = new Set(left.targets.map(targetId));
  return right.targets.some((target) => ids.has(targetId(target)));
};

/**
 * Settings writes, one at a time for each target, so an away machine never holds up another's.
 * Changes that wait for the same targets merge into one write.
 */
export function createSettingsWriteQueue() {
  const waiting: SettingsChange[] = [];
  const listeners = new Set<() => void>();
  let view: SettingsWritesView = { shown: new Map(), pending: false };
  const show = (key: string, targets: readonly ScopedMobileSettingsTarget[] | null) => {
    const shown = new Map(view.shown);
    if (targets === null) shown.delete(key);
    else shown.set(key, targets);
    view = { shown, pending: waiting.length > 0 || sending.size > 0 };
    for (const listener of listeners) listener();
  };
  const sending = new Set<SettingsChange>();
  /** The project overrides last saved from here, until the machine's own stream shows them. */
  const saved = new Map<string, { readonly entry: unknown; readonly at: number }>();

  // A project's overrides are replaced whole, so a write starts from the last one saved.
  const withSaved = (target: ScopedMobileSettingsTarget): ScopedMobileSettingsTarget => {
    const last = saved.get(targetId(target));
    const { environment, projectId } = target;
    if (last === undefined || projectId === null) return target;
    const { settings } = environment.serverConfig;
    const { [projectId]: _before, ...rest } = settings.projectSettingsOverrides;
    const projectSettingsOverrides = (
      last.entry === null ? rest : { ...rest, [projectId]: last.entry }
    ) as typeof settings.projectSettingsOverrides;
    return {
      ...target,
      environment: {
        ...environment,
        serverConfig: {
          ...environment.serverConfig,
          settings: { ...settings, projectSettingsOverrides },
        },
      },
    };
  };

  const keep = (change: SettingsChange, writes: readonly SettingsWrite[]) => {
    for (const target of change.targets) {
      if (target.projectId === null) continue;
      const overrides = writes.find(
        (write) => write.environmentId === target.environment.environmentId,
      )?.patch.projectSettingsOverrides;
      if (overrides === undefined) continue;
      const entry = overrides[target.projectId] ?? null;
      saved.set(targetId(target), { entry, at: Date.now() });
    }
  };

  const run = async (change: SettingsChange) => {
    sending.add(change);
    const targets = change.targets.map(withSaved);
    const writes = planSettingsChange(targets, change.change);
    const ok = await change.send(targets, writes).catch(() => false);
    sending.delete(change);
    if (ok) keep(change, writes);
    startReady();
    const { key } = change;
    const next = [...sending, ...waiting].filter((other) => other.key === key);
    const shown = view.shown.get(key);
    if (ok) {
      show(key, shown ?? null);
      if (next.length > 0) return;
      setTimeout(() => {
        if (view.shown.get(key) === shown) show(key, null);
      }, SETTLE_MS);
    } else {
      const left = next.reduce((now, other) => withChange(now, other.change), change.targets);
      show(key, next.length > 0 ? left : null);
    }
  };

  const startReady = () => {
    // A copy: starting one takes it out of the list.
    for (const change of waiting.slice()) {
      const ahead = waiting.slice(0, waiting.indexOf(change));
      if ([...sending, ...ahead].some((other) => shares(other, change))) continue;
      waiting.splice(waiting.indexOf(change), 1);
      void run(change);
    }
  };

  return {
    view: () => view,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    add: (change: SettingsChange) => {
      if (planSettingsChange(change.targets, change.change).length === 0) return;
      if (![...sending, ...waiting].some((other) => shares(other, change))) {
        for (const id of change.targets.map(targetId)) {
          if (Date.now() - (saved.get(id)?.at ?? 0) > SETTLE_MS) saved.delete(id);
        }
      }
      const last = waiting.findLast((other) => shares(other, change));
      if (last?.key === change.key && "patch" in last.change && "patch" in change.change) {
        waiting[waiting.indexOf(last)] = {
          ...change,
          change: { patch: { ...last.change.patch, ...change.change.patch } },
        };
      } else waiting.push(change);
      startReady();
      show(change.key, withChange(view.shown.get(change.key) ?? change.targets, change.change));
    },
  };
}
