import {
  MAX_MATTER_DELEGATION_PER_ACCOUNT,
  resolveProjectProviderInstanceEnabled,
  type ProviderInstanceId,
  type ServerProvider,
  type ServerSettings,
} from "@t3tools/contracts";
import { isPayPerUseProvider } from "@t3tools/shared/matterUsagePace";

export { isPayPerUseProvider };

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

type DelegationPoolAccessSettings = Pick<ServerSettings, "mattrDelegationExcludedInstanceIds"> & {
  readonly mattrDelegationAllowPayPerUse?: boolean;
  readonly mattrDelegationAllowedPayPerUseInstanceIds?: ReadonlyArray<ProviderInstanceId>;
};

/** Whether a provider may join the delegation pool under the current settings. */
export function isMatterDelegationAccountAllowed(
  settings: DelegationPoolAccessSettings,
  provider: Pick<ServerProvider, "instanceId" | "auth" | "usageLimits">,
): boolean {
  if (settings.mattrDelegationExcludedInstanceIds.includes(provider.instanceId)) return false;
  if (!isPayPerUseProvider(provider)) return true;
  if (settings.mattrDelegationAllowPayPerUse) return true;
  return (settings.mattrDelegationAllowedPayPerUseInstanceIds ?? []).includes(provider.instanceId);
}

/** Patch toggling one account in the delegation pool, keeping pay-per-use opt-in explicit. */
export function withMatterDelegationAccountAllowed(
  settings: DelegationPoolAccessSettings,
  provider: Pick<ServerProvider, "instanceId" | "auth" | "usageLimits">,
  allowed: boolean,
): Pick<
  ServerSettings,
  "mattrDelegationExcludedInstanceIds" | "mattrDelegationAllowedPayPerUseInstanceIds"
> {
  const excluded = withMatterAccountSwitchable(
    settings.mattrDelegationExcludedInstanceIds,
    provider.instanceId,
    allowed,
  );
  const currentAllowed = settings.mattrDelegationAllowedPayPerUseInstanceIds ?? [];
  const nextAllowed = isPayPerUseProvider(provider)
    ? allowed
      ? [...currentAllowed.filter((id) => id !== provider.instanceId), provider.instanceId]
      : currentAllowed.filter((id) => id !== provider.instanceId)
    : currentAllowed;
  return {
    mattrDelegationExcludedInstanceIds: excluded,
    mattrDelegationAllowedPayPerUseInstanceIds: nextAllowed,
  };
}

/** Subagents per account choices, in menu order: 1 to the maximum, then 0 (no limit). */
export const MATTER_DELEGATION_CAP_CHOICES: ReadonlyArray<number> = [
  ...Array.from({ length: MAX_MATTER_DELEGATION_PER_ACCOUNT }, (_, index) => index + 1),
  0,
];
