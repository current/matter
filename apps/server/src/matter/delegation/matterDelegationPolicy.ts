import {
  CLAUDE_CLOUD_DRIVER_KIND,
  claudeCloudAccountInstanceId,
} from "@t3tools/contracts/matterClaudeCloudInstances";
import type { OrchestratorMcpProviderCapability } from "@t3tools/contracts/orchestratorMcp";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { isProviderAvailable, type ServerProvider } from "@t3tools/contracts/server";
import type { ServerSettings } from "@t3tools/contracts/settings";
import { payPerUseNeedsOptIn, rankByUsagePace } from "@t3tools/shared/matterUsagePace";

import { matterDelegationAtCapacity } from "./matterDelegationQueueHooks.ts";

type DelegationSettings = Pick<
  ServerSettings,
  | "agentUsageLimitsVisible"
  | "mattrMultiProviderDelegation"
  | "mattrDelegationExcludedInstanceIds"
  | "mattrDelegationBalanceByPace"
  | "mattrDelegationAllowPayPerUse"
  | "mattrDelegationAllowedPayPerUseInstanceIds"
>;

export const MATTER_DELEGATION_EXCLUDED_CONSTRAINT =
  "The user keeps this instance out of delegation; delegate_task to it fails with instance_excluded.";

export const MATTER_DELEGATION_PAY_PER_USE_CONSTRAINT =
  "This account bills per use now (it has no included usage, or used it up) and the user has not allowed that in the delegation pool; delegate_task to it fails with instance_excluded.";

/** Delegation spreads work by usage left, so agents see usage whenever it is on. */
export const matterUsageVisible = (settings: DelegationSettings): boolean =>
  settings.agentUsageLimitsVisible || settings.mattrMultiProviderDelegation;

/** Exclusions belong to multi-provider delegation; off restores upstream behavior. */
export const matterDelegationExcludes = (
  settings: Pick<
    DelegationSettings,
    "mattrMultiProviderDelegation" | "mattrDelegationExcludedInstanceIds"
  >,
  instanceId: ProviderInstanceId,
): boolean =>
  settings.mattrMultiProviderDelegation &&
  settings.mattrDelegationExcludedInstanceIds.includes(
    claudeCloudAccountInstanceId(instanceId) ?? instanceId,
  );

/**
 * An account billed per use, or past its included usage, needs a tick in the pool, except as the
 * account the caller runs on.
 */
export const matterDelegationNeedsOptIn = (
  settings: DelegationSettings,
  provider: ServerProvider | undefined,
  callerInstanceId: ProviderInstanceId | undefined,
  // oxlint-disable-next-line effecttsgo/global-date -- plain callers ask about this moment
  now: number = Date.now(),
): boolean =>
  settings.mattrMultiProviderDelegation &&
  provider !== undefined &&
  provider.instanceId !== callerInstanceId &&
  payPerUseNeedsOptIn(settings, provider, now);

/** Pace ranking belongs to multi-provider delegation, like exclusions. */
const matterDelegationRanksByPace = (
  settings: Pick<
    DelegationSettings,
    "mattrMultiProviderDelegation" | "mattrDelegationBalanceByPace"
  >,
): boolean => settings.mattrMultiProviderDelegation && settings.mattrDelegationBalanceByPace;

/**
 * Ranks the instances that can run a child right now by usage pace. Excluded instances can't, so
 * they are never ranked. An account whose delegation slots are all taken ranks after every account
 * with one free, so a fan-out spreads instead of queueing. The session block is read once, so live
 * ordering travels here.
 */
export function withMatterDelegationRanks<
  Result extends { readonly providers: ReadonlyArray<OrchestratorMcpProviderCapability> },
>(
  settings: Pick<
    DelegationSettings,
    "mattrMultiProviderDelegation" | "mattrDelegationBalanceByPace"
  >,
  providers: ReadonlyArray<ServerProvider>,
  now: number,
  result: Result,
  atCapacity: ReadonlySet<ProviderInstanceId> = matterDelegationAtCapacity(),
): Result {
  if (!matterDelegationRanksByPace(settings)) return result;
  const eligible = new Set(
    result.providers
      // A cloud instance spends its account's limits and has its own offload advice.
      .filter((entry) => entry.canRunChildTask && entry.driverKind !== CLAUDE_CLOUD_DRIVER_KIND)
      .map((entry) => entry.providerInstanceId),
  );
  const byPace = rankByUsagePace(
    providers.filter((provider) => eligible.has(provider.instanceId)),
    now,
  );
  const ranked = new Map(
    [
      ...byPace.filter(({ provider }) => !atCapacity.has(provider.instanceId)),
      ...byPace.filter(({ provider }) => atCapacity.has(provider.instanceId)),
    ].map(({ provider, pace }, index) => [provider.instanceId, { rank: index + 1, pace }]),
  );
  return {
    ...result,
    providers: result.providers.map((entry) => {
      const ranking = ranked.get(entry.providerInstanceId);
      if (ranking === undefined) return entry;
      const { pace } = ranking;
      return {
        ...entry,
        delegationRank: ranking.rank,
        ...(pace.leftPercentPerHour === null || pace.bindingWindow === null
          ? {}
          : {
              usagePace: {
                leftPercentPerHour: Math.round(pace.leftPercentPerHour * 100) / 100,
                bindingWindow: pace.bindingWindow,
                ...(pace.nearLimit ? { nearLimit: true } : {}),
              },
            }),
      };
    }),
  };
}

export const matterDelegationExcludedMessage = (instanceId: ProviderInstanceId): string =>
  `The user excluded ${instanceId} from delegation in Settings → Threads. Pick another provider from orchestrator_capabilities, or do the work yourself; don't retry ${instanceId}.`;

export const matterDelegationPayPerUseMessage = (instanceId: ProviderInstanceId): string =>
  `${instanceId} bills per use now (it has no included usage, or used it up), and the user has not ticked it in the delegation pool in Settings → Threads. Pick another provider from orchestrator_capabilities, or do the work yourself; don't retry ${instanceId}.`;

/** Instances a delegated child can start on right now: enabled, installed, healthy and signed in. */
const isDelegationReady = (provider: ServerProvider): boolean =>
  provider.enabled &&
  provider.installed &&
  isProviderAvailable(provider) &&
  provider.status !== "error" &&
  provider.status !== "disabled" &&
  provider.auth.status !== "unauthenticated";

export interface MatterDelegationPool {
  readonly pool: ReadonlyArray<ProviderInstanceId>;
  readonly excluded: ReadonlyArray<ProviderInstanceId>;
}

/** Read once per session, so an account past its included usage stays in; each launch checks that. */
export function matterDelegationPool(
  providers: ReadonlyArray<ServerProvider>,
  settings: Pick<
    DelegationSettings,
    | "mattrDelegationExcludedInstanceIds"
    | "mattrDelegationAllowPayPerUse"
    | "mattrDelegationAllowedPayPerUseInstanceIds"
  >,
): MatterDelegationPool {
  const excludedIds = new Set<string>(settings.mattrDelegationExcludedInstanceIds);
  const excluded = providers.filter(
    (provider) =>
      excludedIds.has(provider.instanceId) ||
      (isDelegationReady(provider) && payPerUseNeedsOptIn(settings, provider)),
  );
  return {
    pool: providers
      .filter(
        (provider) =>
          isDelegationReady(provider) &&
          provider.driver !== CLAUDE_CLOUD_DRIVER_KIND &&
          !excluded.includes(provider),
      )
      .map((provider) => provider.instanceId),
    excluded: excluded.map((provider) => provider.instanceId),
  };
}

/** Empty unless delegation is on with two or more instances to spread across, so it costs nothing otherwise. */
export function buildMatterDelegationInstructions(
  settings: Pick<
    DelegationSettings,
    "mattrMultiProviderDelegation" | "mattrDelegationBalanceByPace"
  >,
  { pool, excluded }: MatterDelegationPool,
): string {
  if (!settings.mattrMultiProviderDelegation || pool.length < 2) return "";
  return [
    "<matter_delegation>",
    "This app (Matter) runs the user's subscriptions at the same time. When the user asks for subagents, parallel work, or a task that splits into independent parts:",
    matterDelegationRanksByPace(settings)
      ? "- Call `orchestrator_capabilities` first, then start each independent child with `delegate_task`, spread across the pool. Prefer instances by `delegationRank` (1 first) and fit for the task, spreading children over the top few rather than all on one or on your own provider."
      : "- Call `orchestrator_capabilities` first, then start each independent child with `delegate_task`, spread across the pool. Put work on the instances with the most `usage.windows[].leftPercent` left and the best fit for the task, rather than every child on your own provider.",
    "- Use your native subagent tool only for a quick read-only lookup, or when the user names your current provider.",
    `- Pool: ${pool.join(", ")}`,
    ...(excluded.length === 0 ? [] : [`- Never delegate to: ${excluded.join(", ")}`]),
    "What the user says about providers, models or how many children overrides this block. As a child, follow your brief.",
    "</matter_delegation>",
  ].join("\n");
}
