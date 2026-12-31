import type { ScopedMobileSettingsTarget as SharedTarget } from "@t3tools/client-runtime/matter/scoped-settings";
import { isManagedSettingPath } from "@t3tools/contracts/managedPolicy";
import { mSource, msg } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";
import type { SettingsTarget } from "./settings-environment-filter";

export {
  planMobileScopedSettingsClear,
  planMobileScopedSettingsPatch,
  planServerSettingsWrites,
  resolveMobileSettingsTargets,
  uniformMobileSetting,
} from "@t3tools/client-runtime/matter/scoped-settings";

export type ScopedMobileSettingsTarget = SharedTarget<SettingsTarget>;

/**
 * "Managed by <organization>." when any target's policy locks `path`: the server refuses the
 * whole write then, so the control is managed for the selection.
 */
export function managedSettingReason(
  targets: readonly ScopedMobileSettingsTarget[],
  paths: readonly string[],
  resolve: MessageResolver = mSource,
): string | undefined {
  const policy = targets
    .map((target) => target.environment.serverConfig.managedPolicy)
    .find((candidate) => paths.some((path) => isManagedSettingPath(candidate, path)));
  return policy === undefined
    ? undefined
    : resolve(msg`Managed by ${{ organization: policy.organization }}.`);
}
