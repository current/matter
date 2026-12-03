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

/**
 * The machine settings a page shows and writes, for the machines and project the Settings scope
 * menu picked. The same write queue as the classic server settings pages: one write in flight,
 * later patches merged behind it, and the values shown held at the pre-write targets meanwhile.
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
  const [pendingTargets, setPendingTargets] = useState<
    readonly ScopedMobileSettingsTarget[] | null
  >(null);
  const canWrite =
    targets.length > 0 &&
    targets.every((target) => writableEnvironments.has(target.environment.environmentId));
  const displayTargets = pendingWrites > 0 && pendingTargets !== null ? pendingTargets : targets;
  const reference = displayTargets[0] ?? null;
  const writeSettings = useSettingsWriter();

  const write = (patch: ServerSettingsPatch) => {
    if (writeInFlight.current) {
      const queued = queuedPatch.current;
      queuedPatch.current = {
        key: targetsKey,
        patch: queued?.key === targetsKey ? { ...queued.patch, ...patch } : patch,
      };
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
    setPendingTargets(targets);
    setPendingWrites((count) => count + 1);
    void writeSettings(targets, writes).finally(() => {
      writeInFlight.current = false;
      setPendingTargets(null);
      setPendingWrites((count) => count - 1);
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
    setPendingTargets(targets);
    setPendingWrites((count) => count + 1);
    void writeSettings(targets, writes).finally(() => {
      writeInFlight.current = false;
      queuedPatch.current = null;
      setPendingTargets(null);
      setPendingWrites((count) => count - 1);
    });
  };

  const disabled = !canWrite || pendingWrites > 0 || targets.length === 0;
  const managed = (...keys: string[]) => managedSettingReason(targets, keys, m);
  return {
    targets,
    selectedTargets,
    writableEnvironments,
    reference,
    targetsKey,
    projectSelected,
    projectLabel: selectedProject?.label ?? (projectSelected ? gt("Unavailable project") : null),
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
      return reason === undefined ? subtitle : gt("{subtitle} {reason}", { subtitle, reason });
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
