import type {
  ModelSelection,
  ProjectId,
  ServerProvider,
  ServerProviderUsageWindow,
  ServerSettings,
} from "@t3tools/contracts";
import {
  availableAccountSelection,
  exhaustedUsageWindow,
  modelUsageWindows,
} from "@t3tools/shared/usageLimits";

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
      })
    : null;
  const targetProvider = candidate
    ? input.providers.find((entry) => entry.instanceId === candidate.instanceId)
    : undefined;
  const target =
    candidate &&
    targetProvider &&
    !isNearLimit(targetProvider, candidate.model, input.now) &&
    (input.canSwitchTo?.(targetProvider) ?? true)
      ? candidate
      : null;
  return { window, blocked: exhausted !== undefined, target };
}
