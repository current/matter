import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { ServerSettings } from "@t3tools/contracts/settings";

import { isOnPaidOverage, mayUsePaidOverage, modelUsageWindows } from "./usageLimits.ts";

const HOUR = 3_600_000;
/** A window this close to used up makes its account a last resort, however soon it resets. */
const NEAR_LIMIT_LEFT_PERCENT = 5;

export interface UsagePace {
  /** Usage left per hour until the binding window resets; null when no window says. */
  readonly leftPercentPerHour: number | null;
  readonly bindingWindow: string | null;
  readonly nearLimit: boolean;
}

function upcomingReset(window: ServerProviderUsageWindow, now: number): number | null {
  if (window.resetsAt === undefined) return null;
  const at = Date.parse(window.resetsAt);
  return Number.isFinite(at) && at > now ? at : null;
}

// A window with no upcoming reset has not started (or already refilled): full over its duration.
function windowRate(window: ServerProviderUsageWindow, now: number): number | null {
  const resetsAt = upcomingReset(window, now);
  if (resetsAt !== null) {
    const left = 100 - Math.max(0, Math.min(100, window.usedPercent));
    return left / Math.max((resetsAt - now) / HOUR, 1 / 60);
  }
  if (window.windowDurationMins === undefined || window.windowDurationMins <= 0) return null;
  return 100 / (window.windowDurationMins / 60);
}

/**
 * How much usage an account can afford to spend per hour before its limits reset; the binding
 * (slowest) window wins. Without `model`, model-scoped windows such as "Weekly · Fable" are skipped.
 */
export function usagePace(provider: ServerProvider, now: number, model?: string): UsagePace {
  let leftPercentPerHour: number | null = null;
  let bindingWindow: string | null = null;
  let nearLimit = false;
  // An empty model id matches no model- or provider-scoped window, leaving the account-wide ones.
  for (const window of modelUsageWindows(provider, model ?? "")) {
    const refilled = upcomingReset(window, now) === null && window.resetsAt !== undefined;
    // An account allowed past its limit keeps working; its pace of 0 still ranks it after any
    // account with allowance left.
    if (
      !refilled &&
      window.overageAllowed !== true &&
      100 - window.usedPercent <= NEAR_LIMIT_LEFT_PERCENT
    ) {
      nearLimit = true;
    }
    const rate = windowRate(window, now);
    if (rate !== null && (leftPercentPerHour === null || rate < leftPercentPerHour)) {
      leftPercentPerHour = rate;
      bindingWindow = window.label;
    }
  }
  return { leftPercentPerHour, bindingWindow, nearLimit };
}

/** Best first: a known pace before an unknown one, and anything near its limit last. */
function compareUsagePace(a: UsagePace, b: UsagePace): number {
  if (a.nearLimit !== b.nearLimit) return a.nearLimit ? 1 : -1;
  if (a.leftPercentPerHour === null || b.leftPercentPerHour === null) {
    return (a.leftPercentPerHour === null ? 1 : 0) - (b.leftPercentPerHour === null ? 1 : 0);
  }
  return b.leftPercentPerHour - a.leftPercentPerHour;
}

/** Accounts in the order to give them work; ties keep their input order. */
export function rankByUsagePace(
  providers: ReadonlyArray<ServerProvider>,
  now: number,
  model?: string,
): ReadonlyArray<{ readonly provider: ServerProvider; readonly pace: UsagePace }> {
  return providers
    .map((provider) => ({ provider, pace: usagePace(provider, now, model) }))
    .sort((a, b) => compareUsagePace(a.pace, b.pace));
}

const PAY_PER_USE_AUTH = /api[-_ ]?key|bedrock|vertex|foundry|openrouter/i;

/** Whether an account looks billed per use: an API key or cloud sign-in, not a subscription. */
export function isPayPerUseProvider(
  provider: Pick<ServerProvider, "auth" | "usageLimits">,
): boolean {
  const { auth } = provider;
  if (auth.type !== undefined && PAY_PER_USE_AUTH.test(auth.type)) return true;
  // A subscription behind a proxy also names an endpoint, but it still reports usage windows.
  if ((provider.usageLimits?.windows.length ?? 0) > 0) return false;
  return Boolean(auth.endpoint) || PAY_PER_USE_AUTH.test(auth.label ?? "");
}

/**
 * Whether delegation leaves this account out until the user ticks it: it bills per use and the
 * install doesn't allow those anyway, or with `now`, it is on paid overage, which only a tick allows.
 */
export function payPerUseNeedsOptIn(
  settings: Pick<
    ServerSettings,
    "mattrDelegationAllowPayPerUse" | "mattrDelegationAllowedPayPerUseInstanceIds"
  >,
  provider: ServerProvider,
  now?: number,
): boolean {
  if (mayUsePaidOverage(settings, provider.instanceId)) return false;
  return (
    (isPayPerUseProvider(provider) && !settings.mattrDelegationAllowPayPerUse) ||
    (now !== undefined && isOnPaidOverage(provider, now, null))
  );
}
