import type { ScopedMobileSettingsTarget } from "@t3tools/client-runtime/matter/scoped-settings";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { isManagedSettingPath } from "@t3tools/contracts/managedPolicy";
import {
  MAX_SIDEBAR_AUTO_SETTLE_AFTER_DAYS,
  MIN_SIDEBAR_AUTO_SETTLE_AFTER_DAYS,
  type ServerSettings,
} from "@t3tools/contracts/settings";
import { msg } from "gt-i18n";

import type { MessageResolver } from "../../i18n/messages.ts";

export {
  planMobileScopedSettingsClear,
  planMobileScopedSettingsPatch,
  planServerSettingsWrites,
  resolveMobileSettingsTargets,
  type ScopedMobileSettingsTarget,
  uniformMobileSetting,
} from "@t3tools/client-runtime/matter/scoped-settings";

export type AutoSettleSettings = Pick<
  ServerSettings,
  "sidebarAutoSettleAfterDays" | "sidebarAutoSettleOnMerge"
>;

export interface AutoSettleSyncTarget {
  readonly environmentId: EnvironmentId;
  readonly projectId?: ProjectId | null;
  readonly label: string;
  readonly settings: AutoSettleSettings | null;
}

export function clampAutoSettleDays(value: number): number {
  if (!Number.isFinite(value)) return MIN_SIDEBAR_AUTO_SETTLE_AFTER_DAYS;
  return Math.min(
    MAX_SIDEBAR_AUTO_SETTLE_AFTER_DAYS,
    Math.max(MIN_SIDEBAR_AUTO_SETTLE_AFTER_DAYS, Math.round(value)),
  );
}

export function managedSettingReason(
  targets: readonly ScopedMobileSettingsTarget[],
  paths: readonly string[],
  resolve: MessageResolver,
): string | undefined {
  const policy = targets
    .map((target) => target.environment.serverConfig.managedPolicy)
    .find((candidate) => paths.some((path) => isManagedSettingPath(candidate, path)));
  return policy === undefined
    ? undefined
    : resolve(msg`Managed by ${{ organization: policy.organization }}.`);
}

export function planAutoSettleSettingsSync(
  reference: {
    readonly environmentId: EnvironmentId;
    readonly projectId?: ProjectId | null;
    readonly settings: AutoSettleSettings;
  },
  targets: readonly AutoSettleSyncTarget[],
) {
  const patch: AutoSettleSettings = {
    sidebarAutoSettleAfterDays: reference.settings.sidebarAutoSettleAfterDays,
    sidebarAutoSettleOnMerge: reference.settings.sidebarAutoSettleOnMerge,
  };
  const mismatches = targets.filter(
    (target) =>
      (target.environmentId !== reference.environmentId ||
        target.projectId !== reference.projectId) &&
      target.settings !== null &&
      (target.settings.sidebarAutoSettleAfterDays !== patch.sidebarAutoSettleAfterDays ||
        target.settings.sidebarAutoSettleOnMerge !== patch.sidebarAutoSettleOnMerge),
  );
  return { patch, mismatches };
}
