import {
  MAX_MATTER_DELEGATION_PER_ACCOUNT,
  resolveProjectProviderInstanceEnabled,
  type ProviderInstanceId,
  type ServerProvider,
  type ServerSettings,
} from "@t3tools/contracts";

/**
 * The accounts a machine's account switching or delegation pool can list: the instances its own
 * settings enable. Provider snapshots also carry instances only a project enables, which machine
 * settings don't reach.
 */
export function matterSwitchableAccounts<Provider extends Pick<ServerProvider, "instanceId">>(
  providers: ReadonlyArray<Provider>,
  settings: Pick<ServerSettings, "providerInstances" | "projectSettingsOverrides">,
): ReadonlyArray<Provider> {
  return providers.filter((provider) =>
    resolveProjectProviderInstanceEnabled(settings, null, provider.instanceId),
  );
}

/** The exclusion list with `instanceId` let in (`switchable`) or kept out, each id once. */
export function withMatterAccountSwitchable(
  excludedInstanceIds: ReadonlyArray<ProviderInstanceId>,
  instanceId: ProviderInstanceId,
  switchable: boolean,
): ReadonlyArray<ProviderInstanceId> {
  const others = excludedInstanceIds.filter((id) => id !== instanceId);
  return switchable ? others : [...others, instanceId];
}

/** Subagents per account choices, in menu order: 1 to the maximum, then 0 (no limit). */
export const MATTER_DELEGATION_CAP_CHOICES: ReadonlyArray<number> = [
  ...Array.from({ length: MAX_MATTER_DELEGATION_PER_ACCOUNT }, (_, index) => index + 1),
  0,
];
