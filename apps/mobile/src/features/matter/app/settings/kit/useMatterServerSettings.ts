import {
  createSettingsWriteQueue,
  settingsTargetsKey,
  settingsWithWrites,
} from "@t3tools/client-runtime/matter/settings-write-queue";
import { AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import {
  PROJECT_SCOPED_SERVER_SETTING_KEYS,
  type ProjectScopedServerSettingKey,
  type ServerSettings,
  type ServerSettingsPatch,
} from "@t3tools/contracts/settings";
import { useGT, useMessages } from "gt-react-native";
import { useState, useSyncExternalStore } from "react";

import { readEnvironmentScope, useEnvironmentsWithScope } from "../../../../../state/session";
import {
  type SettingsTarget,
  useSettingsEnvironmentFilter,
} from "../../../../settings/settings-environment-filter";
import {
  managedSettingReason,
  resolveMobileSettingsTargets,
  uniformMobileSetting,
} from "../../../../settings/settings-scoped-server";
import { useSettingsWriter } from "../../../../settings/useSettingsWriter";

/**
 * The machine settings a page shows and writes, for the machines and project the Settings scope
 * menu picked. A change is sent to the targets it was made for, behind any still on its way to
 * them, and the page shows the new values until the machines answer.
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
  const [queue] = useState(() => createSettingsWriteQueue<SettingsTarget>());
  const writes = useSyncExternalStore(queue.subscribe, queue.view);
  const targetsKey = settingsTargetsKey(targets);
  const canWrite =
    targets.length > 0 &&
    targets.every((target) => writableEnvironments.has(target.environment.environmentId));
  const displayTargets = settingsWithWrites(targets, writes);
  const reference = displayTargets[0] ?? null;
  const writeSettings = useSettingsWriter();

  const submit = async (change: Parameters<typeof queue.add>[0]["change"]): Promise<boolean> =>
    targets.length > 0 &&
    targets.every((target) =>
      readEnvironmentScope(target.environment.environmentId, AuthSettingsWriteScope),
    ) &&
    queue.add({ targets, change, send: (to, _writes, plan) => writeSettings(to, plan) });

  // Not while a write runs: a later change queues behind it, and dimming the page would flash it.
  const disabled = !canWrite || targets.length === 0;
  const managed = (...keys: string[]) => managedSettingReason(targets, keys, m);
  return {
    targets,
    /** The targets with the changes on their way to them. */
    displayTargets,
    selectedTargets,
    writableEnvironments,
    reference,
    targetsKey,
    projectSelected,
    projectLabel: selectedProject?.label ?? (projectSelected ? gt`Unavailable project` : null),
    hasProjectOverrides: targets.some((target) =>
      projectKeys.some((key) => target.sources[key] === "project"),
    ),
    pending: writes.pending,
    canWrite,
    disabled,
    /** One value for every target, or null when they differ. */
    uniform: <K extends keyof ServerSettings>(key: K) => uniformMobileSetting(displayTargets, key),
    /** `uniform` folds a real null into "mixed"; nullable keys need the distinction. */
    isMixed: (key: keyof ServerSettings) =>
      reference === null ||
      displayTargets.some((entry) => entry.settings[key] !== reference.settings[key]),
    /** Resolves whether everything saved. */
    write: (patch: ServerSettingsPatch) => submit({ patch }),
    clearProjectOverrides: () => submit({ clear: projectKeys }),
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
