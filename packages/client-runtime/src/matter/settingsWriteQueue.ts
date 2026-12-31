// oxlint-disable effecttsgo/global-timers, effecttsgo/global-date -- Settings pages run the queue outside an Effect runtime.
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  ProjectScopedServerSettingKey,
  ServerSettings,
  ServerSettingsPatch,
} from "@t3tools/contracts/settings";
import { resolveWorktreeCleanup } from "@t3tools/shared/projectSettings";

import { environmentWorktreeCleanupPatch } from "../worktreeCleanupSettings.ts";
import {
  planMobileScopedSettingsClear,
  planServerSettingsWrites,
  type ScopedMobileSettingsTarget,
  type ScopedSettingsEnvironment,
} from "./scopedSettings.ts";

/**
 * How long a saved value stays up: the machine's new settings arrive on their own stream, sometimes
 * after its answer, and letting go at the answer could flash the old one.
 */
const SETTLE_MS = 1_000;

interface SettingsWrite {
  readonly environmentId: EnvironmentId;
  readonly patch: ServerSettingsPatch;
}

type Target<E extends ScopedSettingsEnvironment> = ScopedMobileSettingsTarget<E>;

type Change =
  | { readonly patch: ServerSettingsPatch }
  | { readonly clear: readonly ProjectScopedServerSettingKey[] };

interface SettingsRequest<E extends ScopedSettingsEnvironment> {
  /** The targets the change was made for, whatever the page shows once it is sent. */
  readonly targets: readonly Target<E>[];
  readonly change: Change;
  /**
   * Sends one machine's writes, and says whether it took them. `plan` makes them again from targets
   * whose settings changed meanwhile.
   */
  readonly send: (
    targets: readonly Target<E>[],
    writes: readonly SettingsWrite[],
    plan: (targets: readonly Target<E>[]) => readonly SettingsWrite[],
  ) => Promise<boolean>;
}

/** One machine's part of a change. */
interface SettingsChange<
  E extends ScopedSettingsEnvironment = ScopedSettingsEnvironment,
> extends SettingsRequest<E> {
  /** Its targets, as one name: changes made for the same ones merge while they wait. */
  readonly key: string;
  /** Told whether the machine took it. */
  readonly settle: (saved: boolean) => void;
}

const targetId = (target: ScopedMobileSettingsTarget) =>
  `${target.environment.environmentId}:${target.projectId}`;

export const settingsTargetsKey = (targets: readonly ScopedMobileSettingsTarget[]) =>
  targets.map(targetId).join(",");

function planSettingsChange(
  targets: readonly ScopedMobileSettingsTarget[],
  change: Change,
): readonly SettingsWrite[] {
  if ("clear" in change) return planMobileScopedSettingsClear(targets, change.clear);
  const projects = targets.some((target) => target.projectId !== null);
  return planServerSettingsWrites(targets, projects, change.patch);
}

interface SettingsWritesView {
  /** The changes the machines' own settings may not show yet, oldest first. */
  readonly changes: readonly Pick<SettingsChange, "targets" | "change">[];
  readonly pending: boolean;
}

/** Cleanup rules are saved a few at a time, so one change must not drop the rules of another. */
function mergeSettingsPatches(
  earlier: ServerSettingsPatch,
  later: ServerSettingsPatch,
): ServerSettingsPatch {
  const [before, after] = [earlier.worktreeCleanup, later.worktreeCleanup];
  return {
    ...earlier,
    ...later,
    ...(earlier.storageCleanup && later.storageCleanup
      ? { storageCleanup: { ...earlier.storageCleanup, ...later.storageCleanup } }
      : {}),
    ...(before?.mode === "custom" && after?.mode === "custom"
      ? { worktreeCleanup: { mode: "custom", rules: { ...before.rules, ...after.rules } } }
      : {}),
  };
}

/** The settings a target will show once it took the patch, with the cleanup rules it leaves out. */
function settingsWithPatch(
  settings: ServerSettings,
  sent: ServerSettingsPatch,
  projectId: Target<ScopedSettingsEnvironment>["projectId"],
): ServerSettings {
  const patch = projectId === null ? environmentWorktreeCleanupPatch(settings, sent) : sent;
  const { storageCleanup, worktreeCleanup } = patch;
  return {
    ...settings,
    ...patch,
    ...(storageCleanup
      ? { storageCleanup: { ...settings.storageCleanup, ...storageCleanup } }
      : {}),
    ...(worktreeCleanup?.mode === "custom"
      ? {
          worktreeCleanup: {
            mode: "custom",
            rules: { ...resolveWorktreeCleanup(settings, null), ...worktreeCleanup.rules },
          },
        }
      : {}),
  } as ServerSettings;
}

/**
 * The targets with the changes on their way to them, so a control moves on the tap and stays where
 * it went. A refused change is gone from the view, which leaves what the machine really has.
 */
export function settingsWithWrites<E extends ScopedSettingsEnvironment>(
  targets: readonly Target<E>[],
  { changes }: SettingsWritesView,
): readonly Target<E>[] {
  if (changes.length === 0) return targets;
  return targets.map((target) => {
    const patches = changes.flatMap(({ targets: changed, change }) =>
      "patch" in change && changed.some((other) => targetId(other) === targetId(target))
        ? [change.patch]
        : [],
    );
    return patches.length === 0
      ? target
      : {
          ...target,
          settings: patches.reduce<ServerSettings>(
            (settings, patch) => settingsWithPatch(settings, patch, target.projectId),
            target.settings,
          ),
        };
  });
}

const shares = (left: Pick<SettingsChange, "targets">, right: Pick<SettingsChange, "targets">) => {
  const ids = new Set(left.targets.map(targetId));
  return right.targets.some((target) => ids.has(targetId(target)));
};

/**
 * Settings writes, each machine's on its own and one at a time for each target, so an away machine
 * never holds up another's or hides what it saved. Changes that wait for the same targets merge.
 */
export function createSettingsWriteQueue<
  E extends ScopedSettingsEnvironment = ScopedSettingsEnvironment,
>() {
  const waiting: SettingsChange<E>[] = [];
  const listeners = new Set<() => void>();
  const sending = new Set<SettingsChange<E>>();
  const settling = new Set<SettingsChange<E>>();
  let view: SettingsWritesView = { changes: [], pending: false };
  const update = () => {
    view = {
      changes: [...settling, ...sending, ...waiting],
      pending: waiting.length > 0 || sending.size > 0,
    };
    for (const listener of listeners) listener();
  };
  /** The project overrides last saved from here, until the machine's own stream shows them. */
  const saved = new Map<string, { readonly entry: unknown; readonly at: number }>();

  // A project's overrides are replaced whole, so a write starts from the last one saved.
  const withSaved = (target: Target<E>): Target<E> => {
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

  const keep = (change: SettingsChange<E>, writes: readonly SettingsWrite[]) => {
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

  const run = async (change: SettingsChange<E>) => {
    sending.add(change);
    const targets = change.targets.map(withSaved);
    const plan = (to: readonly Target<E>[]) => planSettingsChange(to, change.change);
    const writes = plan(targets);
    const ok = await change.send(targets, writes, plan).catch(() => false);
    sending.delete(change);
    if (ok) {
      keep(change, writes);
      settling.add(change);
      setTimeout(() => {
        settling.delete(change);
        update();
      }, SETTLE_MS);
    }
    startReady();
    update();
    change.settle(ok);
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

  const enqueue = (change: SettingsChange<E>) => {
    if (planSettingsChange(change.targets, change.change).length === 0) {
      change.settle(true);
      return;
    }
    if (![...sending, ...waiting].some((other) => shares(other, change))) {
      for (const id of change.targets.map(targetId)) {
        if (Date.now() - (saved.get(id)?.at ?? 0) > SETTLE_MS) saved.delete(id);
      }
    }
    const last = waiting.findLast((other) => shares(other, change));
    if (last?.key === change.key && "patch" in last.change && "patch" in change.change) {
      waiting[waiting.indexOf(last)] = {
        ...change,
        change: { patch: mergeSettingsPatches(last.change.patch, change.change.patch) },
        settle: (ok) => {
          last.settle(ok);
          change.settle(ok);
        },
      };
    } else waiting.push(change);
  };

  return {
    view: () => view,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Resolves whether every machine took it. */
    add: async (request: SettingsRequest<E>): Promise<boolean> => {
      const answers: Promise<boolean>[] = [];
      const machines = new Set(request.targets.map((target) => target.environment.environmentId));
      for (const machine of machines) {
        const targets = request.targets.filter(
          (target) => target.environment.environmentId === machine,
        );
        answers.push(
          new Promise((settle) => {
            enqueue({ ...request, targets, key: settingsTargetsKey(targets), settle });
          }),
        );
      }
      startReady();
      update();
      return (await Promise.all(answers)).every(Boolean);
    },
  };
}
