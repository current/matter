import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { ServerSettings } from "@t3tools/contracts/settings";
import {
  availableAccountSelection,
  exhaustedUsageWindow,
  modelUsageWindows,
  planUsageWindows,
} from "@t3tools/shared/usageLimits";

/** Antigravity meters Gemini and third-party ("3p-") pools apart; summary meters show Gemini. */
function isAntigravityPrimaryWindow(
  window: Pick<ServerProviderUsageWindow, "id" | "label">,
): boolean {
  const idPrefix = window.id.match(/^(.+)-[^-]+$/)?.[1]?.toLowerCase();
  if (idPrefix === "gemini" || idPrefix?.startsWith("gemini-")) return true;
  if (idPrefix === "3p" || idPrefix?.startsWith("3p-")) return false;
  const label = window.label.trim().toLowerCase();
  return (
    label === "session" ||
    label === "weekly" ||
    label.startsWith("gemini ") ||
    label.startsWith("gemini ·")
  );
}

/**
 * Windows that represent a provider's primary account-wide allowance for compact summary meters
 * (status bar, sidebar footer, widgets), excluding model-only and secondary third-party pools.
 */
export function primaryUsageMeterWindows(
  driver: string | undefined,
  windows: ReadonlyArray<ServerProviderUsageWindow>,
): ReadonlyArray<ServerProviderUsageWindow> {
  const planWindows = planUsageWindows(driver, windows);
  const general = planWindows.filter((window) => (window.modelIds?.length ?? 0) === 0);
  const primary = driver === "antigravity" ? general.filter(isAntigravityPrimaryWindow) : general;
  if (primary.length > 0) return primary;
  return general.length > 0 ? general : planWindows;
}

/** Used share at which the composer starts warning about the account it will send on. */
const MATTER_LIMIT_BAND_THRESHOLD = 90;

export interface MatterLimitBand {
  /** The window the copy names: the exhausted one, else the tightest. */
  readonly window: ServerProviderUsageWindow;
  readonly blocked: boolean;
  /** Another account to send on instead, or null when none has usage left. */
  readonly target: ModelSelection | null;
}

/** Cursor's auto models draw on either pool, so only the roomier one binds. */
function eitherPoolServes(provider: ServerProvider, model: string) {
  return provider.driver === "cursor" && /^(auto|default|grok|composer)/.test(model);
}

/** The binding window for this model, ignoring windows that already reset. */
function bindingWindow(provider: ServerProvider, model: string, now: number) {
  const windows = modelUsageWindows(provider, model).filter(
    (window) => !window.resetsAt || !(Date.parse(window.resetsAt) <= now),
  );
  if (windows.length === 0) return null;
  const pickRoomier = eitherPoolServes(provider, model);
  return windows.reduce((best, window) =>
    pickRoomier
      ? window.usedPercent < best.usedPercent
        ? window
        : best
      : window.usedPercent > best.usedPercent
        ? window
        : best,
  );
}

function isNearLimit(provider: ServerProvider, model: string, now: number) {
  const window = bindingWindow(provider, model, now);
  return window !== null && window.usedPercent >= MATTER_LIMIT_BAND_THRESHOLD;
}

/**
 * Warns while the selected account is at or past the threshold on a window that applies to the
 * selected model. The offered switch follows account fallback (same driver first, excluded
 * instances never), whether or not automatic fallback is on, since pressing it is a manual pick.
 */
export function deriveMatterLimitBand(input: {
  readonly providers: readonly ServerProvider[];
  readonly selection: ModelSelection | null;
  readonly settings: ServerSettings | undefined;
  readonly projectId?: ProjectId | null;
  readonly now: number;
  /** False for accounts the composer can't switch to here, such as another driver mid-session. */
  readonly canSwitchTo?: (provider: ServerProvider) => boolean;
}): MatterLimitBand | null {
  const selection = input.selection;
  if (!selection) return null;
  const provider = input.providers.find((entry) => entry.instanceId === selection.instanceId);
  if (!provider) return null;
  const exhausted = exhaustedUsageWindow(provider, input.now, selection.model);
  const binding = bindingWindow(provider, selection.model, input.now);
  const window = exhausted ?? binding;
  if (!window || (!exhausted && window.usedPercent < MATTER_LIMIT_BAND_THRESHOLD)) return null;

  const candidate = input.settings
    ? availableAccountSelection({
        providers: input.providers,
        now: input.now,
        settings: { ...input.settings, fallbackToAvailableAccounts: true },
        projectId: input.projectId ?? null,
        selection,
        exhausted: true,
        offersOverage: true,
      })
    : null;
  const targetProvider = candidate
    ? input.providers.find((entry) => entry.instanceId === candidate.instanceId)
    : undefined;
  // An account at its limit that may go over it still beats one that has stopped.
  const targetHasRoom =
    candidate !== null &&
    targetProvider !== undefined &&
    (!isNearLimit(targetProvider, candidate.model, input.now) ||
      (exhausted !== undefined &&
        bindingWindow(targetProvider, candidate.model, input.now)?.overageAllowed === true));
  const target =
    candidate && targetProvider && targetHasRoom && (input.canSwitchTo?.(targetProvider) ?? true)
      ? candidate
      : null;
  return { window, blocked: exhausted !== undefined, target };
}
