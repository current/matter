/**
 * How Voice Mode shows over other apps on the desktop: the floating orb panel at the bottom of
 * the screen, or the notch Island's voice panel.
 */
export type VoiceOverlayMode = "orb" | "island";

/** Main → panel: the latest `VoiceOverlaySnapshot`. */
export const VOICE_ORB_PANEL_SNAPSHOT_CHANNEL = "matter:voice-orb-panel:snapshot";
/** Panel → main: a `VoiceOrbPanelAction`, forwarded to the main renderer. */
export const VOICE_ORB_PANEL_ACTION_CHANNEL = "matter:voice-orb-panel:action";
/** Panel → main: the card's height and whether the pointer is over it. */
export const VOICE_ORB_PANEL_LAYOUT_CHANNEL = "matter:voice-orb-panel:layout";
/** Main renderer → main: `VoiceOverlaySnapshot | null`. */
export const VOICE_ORB_PANEL_SYNC_CHANNEL = "desktop:voice-orb-panel-sync";
/** Main → main renderer: a `VoiceOrbPanelAction` to run. */
export const VOICE_ORB_PANEL_RENDERER_ACTION_CHANNEL = "desktop:voice-orb-panel-action";

/** `VoiceExceptionActionId`s; the web panel's `action:${id}` fails to compile if they drift. */
const EXCEPTION_ACTIONS: ReadonlySet<string> = new Set([
  "retry",
  "open-mic-settings",
  "cancel-launch",
  "review-approval",
  "resume",
  "open-voice-settings",
  "show-request",
] as const);

export type VoiceOrbPanelAction =
  | "toggle-mute"
  | "end"
  | "open"
  | `action:${
      | "retry"
      | "open-mic-settings"
      | "cancel-launch"
      | "review-approval"
      | "resume"
      | "open-voice-settings"
      | "show-request"}`;

export function isVoiceOrbPanelAction(raw: unknown): raw is VoiceOrbPanelAction {
  if (typeof raw !== "string") return false;
  if (raw === "toggle-mute" || raw === "end" || raw === "open") return true;
  return raw.startsWith("action:") && EXCEPTION_ACTIONS.has(raw.slice("action:".length));
}

/** Actions that land in Matter's window, so it comes forward to show them. */
export function voiceOrbPanelActionRevealsMain(action: VoiceOrbPanelAction): boolean {
  return (
    action === "open" ||
    action === "action:review-approval" ||
    action === "action:open-voice-settings" ||
    action === "action:show-request"
  );
}

/**
 * The panel shows while a Voice Mode session is open and Matter's window is not the one in
 * front; there the in-page overlay or the chat's own Voice Mode bar draws the session.
 */
/** "Island only" needs the Island; with it off, the orb panel is all there is over other apps. */
export function shouldShowVoiceOrbPanel(input: {
  readonly sessionOpen: boolean;
  readonly mainWindowFocused: boolean;
  readonly voiceOverlay: VoiceOverlayMode;
  readonly islandEnabled: boolean;
}): boolean {
  return (
    input.sessionOpen &&
    !input.mainWindowFocused &&
    (input.voiceOverlay === "orb" || !input.islandEnabled)
  );
}

export const VOICE_ORB_PANEL_WIDTH = 448;
/** Room above the card for the buttons' tooltips, and below it for its shadow. */
export const VOICE_ORB_PANEL_PAD_TOP = 40;
export const VOICE_ORB_PANEL_PAD_BOTTOM = 20;
const CARD_GAP_ABOVE_WORK_AREA_BOTTOM = 24;
const MIN_HEIGHT = 100;
const MAX_HEIGHT = 280;
export const VOICE_ORB_PANEL_DEFAULT_HEIGHT = 140;

/** Bottom-centre of the work area (above the Dock), the card itself 24pt above its edge. */
export function voiceOrbPanelBounds(
  workArea: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  },
  height: number,
): { readonly x: number; readonly y: number; readonly width: number; readonly height: number } {
  const clamped = Math.round(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, height)));
  const bottom =
    workArea.y + workArea.height - CARD_GAP_ABOVE_WORK_AREA_BOTTOM + VOICE_ORB_PANEL_PAD_BOTTOM;
  return {
    x: Math.round(workArea.x + (workArea.width - VOICE_ORB_PANEL_WIDTH) / 2),
    y: Math.round(bottom - clamped),
    width: VOICE_ORB_PANEL_WIDTH,
    height: clamped,
  };
}

/**
 * At most one send per `intervalMs`, always ending on the newest value. Audio levels re-render
 * the host many times a second; the panel only needs about 20 frames of them.
 */
export function createTrailingThrottle<T>(
  intervalMs: number,
  send: (value: T) => void,
  clock: {
    readonly now: () => number;
    readonly schedule: (run: () => void, delayMs: number) => () => void;
  },
) {
  let last = Number.NEGATIVE_INFINITY;
  let pending: { readonly value: T } | null = null;
  let cancel: (() => void) | null = null;
  const flush = () => {
    cancel = null;
    if (!pending) return;
    const { value } = pending;
    pending = null;
    last = clock.now();
    send(value);
  };
  return {
    push(value: T) {
      pending = { value };
      const wait = intervalMs - (clock.now() - last);
      if (wait <= 0) {
        cancel?.();
        flush();
      } else if (cancel === null) {
        cancel = clock.schedule(flush, wait);
      }
    },
    /** Sends a pending value now (or `value`, skipping the wait). */
    flushNow(value?: T) {
      cancel?.();
      cancel = null;
      if (value !== undefined) pending = { value };
      flush();
    },
    cancel() {
      cancel?.();
      cancel = null;
      pending = null;
    },
  };
}
