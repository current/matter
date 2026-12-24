import {
  AuthSettingsWriteScope,
  PROJECT_SCOPED_SERVER_SETTING_KEYS,
  type ProjectScopedServerSettingKey,
  type ServerSettings,
  type ServerSettingsPatch,
} from "@t3tools/contracts";
import { supportsSharedSettingsSync } from "@t3tools/client-runtime/state/shared-settings";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";

import { readEnvironmentScope, useEnvironmentsWithScope } from "../../../../../state/session";
import { useSettingsEnvironmentFilter } from "../../../../settings/settings-environment-filter";
import {
  managedSettingReason,
  planMobileScopedSettingsClear,
  planMobileScopedSettingsPatch,
  resolveMobileSettingsTargets,
  uniformMobileSetting,
  type ScopedMobileSettingsTarget,
} from "../../../../settings/settings-scoped-server";
import { useSettingsWriter } from "../../../../settings/useSettingsWriter";

/** How long a saved value stays up while the machine's own settings catch up. */
const SETTLE_MS = 1_000;

// Only servers with thread auto-settlement store these, so other targets get the rest of a patch.
const AUTO_SETTLE_SETTING_KEYS: ReadonlySet<string> = new Set([
  "sidebarAutoSettleOnMerge",
  "sidebarAutoSettleAfterDays",
  "autoResumeLimitedThreads",
  "snoozeLimitedThreads",
]);

function planServerSettingsWrites(
  targets: readonly ScopedMobileSettingsTarget[],
  projectSelected: boolean,
  patch: ServerSettingsPatch,
) {
  const capable = targets.filter((target) => supportsSharedSettingsSync(target.environment));
  const others = targets.filter((target) => !supportsSharedSettingsSync(target.environment));
  const othersPatch = Object.fromEntries(
    Object.entries(patch).filter(([key]) => !AUTO_SETTLE_SETTING_KEYS.has(key)),
  ) as ServerSettingsPatch;
  return [
    ...planMobileScopedSettingsPatch(capable, projectSelected, patch),
    ...(Object.keys(othersPatch).length > 0
      ? planMobileScopedSettingsPatch(others, projectSelected, othersPatch)
      : []),
  ];
}

/** The targets as a write will leave them, so a control moves on the tap and stays where it went. */
function withPatch(
  targets: readonly ScopedMobileSettingsTarget[],
  patch: ServerSettingsPatch,
): readonly ScopedMobileSettingsTarget[] {
  return targets.map((target) => ({
    ...target,
    settings: { ...target.settings, ...patch } as ServerSettings,
  }));
}

/**
 * The machine settings a page shows and writes, for the machines and project the Settings scope
 * menu picked. The same write queue as the classic server settings pages: one write in flight,
 * later patches merged behind it, and the page showing the new values until the machines answer.
 */
export function useMatterServerSettings(projectKeys: readonly ProjectScopedServerSettingKey[]) {
  const gt = useGT();
  const m = useMessages();
  const { selectedTargets, projectGroups, selectedProjectKey } = useSettingsEnvironmentFilter();
  const selectedProject = projectGroups.find((group) => group.key === selectedProjectKey) ?? null;
  const writableEnvironments = useEnvironmentsWithScope(selectedTargets, AuthSettingsWriteScope);
  const projectSelected = selectedProjectKey !== null;
  const targets = resolveMobileSettingsTargets(
    selectedTargets,
    projectSelected ? (selectedProject?.members.map((member) => member.project) ?? []) : null,
  );
  const [pendingWrites, setPendingWrites] = useState(0);
  const writeInFlight = useRef(false);
  const queuedPatch = useRef<{ key: string; patch: ServerSettingsPatch } | null>(null);
  const targetsKey = targets
    .map((target) => `${target.environment.environmentId}:${target.projectId}`)
    .join(",");
  const [pendingTargets, setPendingTargets] = useState<{
    readonly key: string;
    readonly targets: readonly ScopedMobileSettingsTarget[];
  } | null>(null);
  const canWrite =
    targets.length > 0 &&
    targets.every((target) => writableEnvironments.has(target.environment.environmentId));
  const displayTargets = pendingTargets?.key === targetsKey ? pendingTargets.targets : targets;
  const reference = displayTargets[0] ?? null;
  const writeSettings = useSettingsWriter();

  // The machine's new settings arrive on their own stream, sometimes after its answer, so a saved
  // value stays up a moment longer: letting go at the answer could flash the old one.
  const generation = useRef(0);
  const release = (saved: boolean) => {
    const mine = generation.current;
    const letGo = () => {
      if (generation.current === mine) setPendingTargets(null);
    };
    if (saved) setTimeout(letGo, SETTLE_MS);
    else letGo();
  };
  const show = (shown: readonly ScopedMobileSettingsTarget[]) => {
    generation.current += 1;
    setPendingTargets({ key: targetsKey, targets: shown });
  };

  const write = (patch: ServerSettingsPatch) => {
    if (writeInFlight.current) {
      const queued = queuedPatch.current;
      queuedPatch.current = {
        key: targetsKey,
        patch: queued?.key === targetsKey ? { ...queued.patch, ...patch } : patch,
      };
      setPendingTargets((shown) =>
        shown === null ? null : { ...shown, targets: withPatch(shown.targets, patch) },
      );
      return;
    }
    if (
      targets.length === 0 ||
      !targets.every((target) =>
        readEnvironmentScope(target.environment.environmentId, AuthSettingsWriteScope),
      )
    )
      return;
    const writes = planServerSettingsWrites(targets, projectSelected, patch);
    if (writes.length === 0) return;
    writeInFlight.current = true;
    show(withPatch(displayTargets, patch));
    setPendingWrites((count) => count + 1);
    void writeSettings(targets, writes).then((saved) => {
      writeInFlight.current = false;
      setPendingWrites((count) => count - 1);
      release(saved);
      const queued = queuedPatch.current;
      queuedPatch.current = null;
      // These targets may not show this write yet, so resend it with the queued patch;
      // project overrides are replaced whole.
      if (queued?.key === targetsKey) write({ ...patch, ...queued.patch });
    });
  };

  const clearProjectOverrides = () => {
    if (
      writeInFlight.current ||
      !targets.every((target) =>
        readEnvironmentScope(target.environment.environmentId, AuthSettingsWriteScope),
      )
    )
      return;
    const writes = planMobileScopedSettingsClear(targets, projectKeys);
    if (writes.length === 0) return;
    writeInFlight.current = true;
    show(targets);
    setPendingWrites((count) => count + 1);
    void writeSettings(targets, writes).then((saved) => {
      writeInFlight.current = false;
      queuedPatch.current = null;
      release(saved);
      setPendingWrites((count) => count - 1);
    });
  };

  // Not while a write runs: a later change queues behind it, and dimming the page would flash it.
  const disabled = !canWrite || targets.length === 0;
  const managed = (...keys: string[]) => managedSettingReason(targets, keys, m);
  return {
    targets,
    selectedTargets,
    writableEnvironments,
    reference,
    targetsKey,
    projectSelected,
    projectLabel: selectedProject?.label ?? (projectSelected ? gt`Unavailable project` : null),
    hasProjectOverrides: targets.some((target) =>
      projectKeys.some((key) => target.sources[key] === "project"),
    ),
    pending: pendingWrites > 0,
    canWrite,
    disabled,
    /** One value for every target, or null when they differ. */
    uniform: <K extends keyof ServerSettings>(key: K) => uniformMobileSetting(displayTargets, key),
    /** `uniform` folds a real null into "mixed"; nullable keys need the distinction. */
    isMixed: (key: keyof ServerSettings) =>
      reference === null ||
      displayTargets.some((entry) => entry.settings[key] !== reference.settings[key]),
    write,
    clearProjectOverrides,
    managed,
    /** A locked row keeps its explanation and says who manages it. */
    managedSubtitle: (key: string, subtitle: string) => {
      const reason = managed(key);
      return reason === undefined ? subtitle : gt`${{ subtitle }} ${{ reason }}`;
    },
    disabledFor: (key: string) =>
      disabled ||
      managed(key) !== undefined ||
      (projectSelected &&
        !PROJECT_SCOPED_SERVER_SETTING_KEYS.includes(key as ProjectScopedServerSettingKey)),
    managedOrganizations: [
      ...new Set(
        targets.flatMap((target) => {
          const policy = target.environment.serverConfig.managedPolicy;
          return policy !== undefined && policy.lockedSettings.length > 0
            ? [policy.organization]
            : [];
        }),
      ),
    ],
  };
}

export type MatterServerSettings = ReturnType<typeof useMatterServerSettings>;
