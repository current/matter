import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import {
  MAX_MATTER_DELEGATION_PER_ACCOUNT,
  resolveProjectProviderInstanceEnabled,
  type ServerSettings,
} from "@t3tools/contracts/settings";
import * as UsagePace from "@t3tools/shared/matterUsagePace";
import { isOnPaidOverage } from "@t3tools/shared/usageLimits";

// oxlint-disable-next-line effecttsgo/global-date -- settings pages ask while they render, outside Effect
const wallClock = () => Date.now();

/** Whether work on this account costs extra now: billed per use, or past its included usage. */
export const isPayPerUseProvider = (provider: ServerProvider, now = wallClock()): boolean =>
  UsagePace.isPayPerUseProvider(provider) || isOnPaidOverage(provider, now, null);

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

type DelegationPoolSettings = Pick<
  ServerSettings,
  | "mattrDelegationExcludedInstanceIds"
  | "mattrDelegationAllowPayPerUse"
  | "mattrDelegationAllowedPayPerUseInstanceIds"
>;

/** Whether an account shows ticked in the delegation pool. */
export const isInMatterDelegationPool = (
  settings: DelegationPoolSettings,
  provider: ServerProvider,
  now = wallClock(),
): boolean =>
  !settings.mattrDelegationExcludedInstanceIds.includes(provider.instanceId) &&
  !UsagePace.payPerUseNeedsOptIn(settings, provider, now);

/** The settings patch for ticking or unticking an account in the delegation pool. */
export function matterDelegationPoolPatch(
  settings: DelegationPoolSettings,
  provider: ServerProvider,
  inPool: boolean,
  now = wallClock(),
): Partial<DelegationPoolSettings> {
  const allowed = settings.mattrDelegationAllowedPayPerUseInstanceIds;
  return {
    mattrDelegationExcludedInstanceIds: withMatterAccountSwitchable(
      settings.mattrDelegationExcludedInstanceIds,
      provider.instanceId,
      inPool,
    ),
    ...(inPool && UsagePace.payPerUseNeedsOptIn(settings, provider, now)
      ? { mattrDelegationAllowedPayPerUseInstanceIds: [...allowed, provider.instanceId] }
      : {}),
    // The tick also lets account switching and predictions spend, so unticking takes that back.
    ...(!inPool && allowed.includes(provider.instanceId)
      ? {
          mattrDelegationAllowedPayPerUseInstanceIds: allowed.filter(
            (id) => id !== provider.instanceId,
          ),
        }
      : {}),
  };
}

/** Subagents per account choices, in menu order: 1 to the maximum, then 0 (no limit). */
export const MATTER_DELEGATION_CAP_CHOICES: ReadonlyArray<number> = [
  ...Array.from({ length: MAX_MATTER_DELEGATION_PER_ACCOUNT }, (_, index) => index + 1),
  0,
];
