// oxlint-disable effecttsgo/global-date, effecttsgo/global-timers -- Electron IPC and modifier handlers (hide fallback, hold delay, drag watch, double-tap timing) run outside Effect fibers.
import {
  MATTER_BOT_AVATAR_SHAPE_KEYS,
  avatarTree,
  type SvgNode,
} from "@t3tools/client-runtime/matter/bot-avatar";
import type { MatterGlobalVoicePresentation } from "@t3tools/contracts/matterGlobalVoice";
import {
  globalVoiceSessionView,
  withVoiceWorkTitle,
} from "../../../../matter/voice-assistant/voiceSessionView.ts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Electron from "electron";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import {
  MODIFIER_TAP_MAX_SECONDS,
  isMacDragEvent,
  startMacSingleTapModifierMonitor,
  type MacModifierEvent,
  type MacMonitorEvent,
  type MacSingleTapModifier,
} from "../../../../matter/island/MacControlTapMonitor.ts";
import { buildIslandHtml } from "../../../../matter/island/islandHtml.ts";
import {
  islandModel,
  type IslandModifierGestureState,
} from "../../../../matter/island/islandModel.ts";
import {
  ISLAND_DROP_ARM_HEIGHT,
  ISLAND_DROP_ARM_SLOP,
  ISLAND_DROP_CATCH_HEIGHT,
  ISLAND_DROP_ZONES_WIDTH,
  ISLAND_WINDOW_WIDTH,
  NOTCHED_DISPLAY_NOTCH_WIDTH,
  computeIslandPlacement,
  type ComputedIslandPlacement,
} from "../../../../matter/island/islandPlacement.ts";
import { shouldKeepIslandWindowAlive } from "../../../../matter/island/islandVisibility.ts";
import {
  DEFAULT_ISLAND_SETTINGS,
  ISLAND_ACTION_CHANNEL,
  ISLAND_ANIMATION_IDLE_CHANNEL,
  ISLAND_CONTEXT_MENU_CHANNEL,
  ISLAND_DISPLAY_METRICS_CHANNEL,
  ISLAND_EXPAND_REQUEST_CHANNEL,
  ISLAND_FOCUS_WINDOW_CHANNEL,
  ISLAND_RELEASE_FOCUS_CHANNEL,
  ISLAND_SET_MOUSE_PASSTHROUGH_CHANNEL,
  ISLAND_SNAPSHOT_CHANNEL,
  type ComposerDictationHoldPhase,
  type IslandAction,
  type GlobalVoiceControl,
  type IslandDisplayMetrics,
  type IslandSettings,
  type IslandSnapshot,
  type IslandWindowCommand,
} from "../../../../matter/island/types.ts";
import { MacPermissions } from "../permissions/MacPermissions.ts";
import { focusIslandWithoutActivating } from "./IslandMacPanel.ts";

const ISLAND_FALLBACK_SHORTCUT = "CommandOrControl+Shift+Space";
const HIDE_FALLBACK_TIMEOUT_MS = 420;
const DRAG_WATCH_INTERVAL_MS = 60;
const MONITOR_RETRY_BASE_MS = 1000;
const MONITOR_RETRY_MAX_MS = 30_000;
// A poller that ran this long before dying restarts from the shortest backoff again.
const MONITOR_STABLE_MS = 60_000;
// A hold for island dictation starts once it can no longer be the first half of a double tap.
const ISLAND_HOLD_START_DELAY_MS = Math.round(MODIFIER_TAP_MAX_SECONDS * 1000);

export function buildIslandWindowOptions(
  bounds: ComputedIslandPlacement["bounds"],
  preloadPath: string,
  isMac: boolean,
): Electron.BrowserWindowConstructorOptions {
  return {
    ...bounds,
    show: false,
    frame: false,
    transparent: true,
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    // Peek's Approve / Deny answer on the first click without the island taking focus.
    acceptFirstMouse: true,
    // Required on macOS so AppKit does not clamp y down to display.workArea.y on showInactive()/show().
    enableLargerThanScreen: true,
    backgroundColor: "#00000000",
    ...(isMac
      ? {
          // NSPanel with the non-activating style mask: keying it never activates Matter.
          type: "panel" as const,
          roundedCorners: false,
          hiddenInMissionControl: true,
        }
      : {}),
    webPreferences: {
      preload: preloadPath,
      backgroundThrottling: false,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  };
}

export type ModifierTarget = "main" | "island" | "none";

export type ResolvedModifierEvent =
  | { readonly kind: "toggle" }
  | {
      readonly kind: "hold";
      readonly target: "main" | "island";
      readonly phase: ComposerDictationHoldPhase;
    };

export interface ModifierRoutingState {
  readonly gesture: IslandModifierGestureState;
  /** Where the current hold dictates; fixed at hold start so focus changes mid-hold don't move it. */
  readonly holdTarget: "main" | "island" | null;
}

export const INITIAL_MODIFIER_ROUTING: ModifierRoutingState = {
  gesture: { lastTapAt: null },
  holdTarget: null,
};

/**
 * Taps: a double tap opens or closes the island. Holds dictate into whatever composer was focused
 * when the hold started: the main window's, or the open island's. A hold elsewhere is ignored
 * through its release.
 */
export function routeModifierEvent(
  state: ModifierRoutingState,
  event: MacModifierEvent,
  focused: ModifierTarget,
  nowMs: number,
): { readonly state: ModifierRoutingState; readonly events: ReadonlyArray<ResolvedModifierEvent> } {
  const gesture = islandModel.stepModifierGesture(state.gesture, event, nowMs);
  const events: ResolvedModifierEvent[] = [];
  let holdTarget = state.holdTarget;
  switch (event) {
    case "hold-start":
      holdTarget = focused === "none" ? null : focused;
      if (holdTarget) events.push({ kind: "hold", target: holdTarget, phase: "start" });
      break;
    case "hold-end":
    case "hold-cancel":
      if (holdTarget) {
        events.push({
          kind: "hold",
          target: holdTarget,
          phase: event === "hold-end" ? "end" : "cancel",
        });
      }
      holdTarget = null;
      break;
    case "tap":
      if (gesture.toggle) events.push({ kind: "toggle" });
      break;
  }
  return { state: { gesture: gesture.state, holdTarget }, events };
}

/**
 * Whether a drag's cursor (screen points) should show the drop zones. A drag has to touch the
 * notch to arm them; once armed it stays caught over the zones' card. Anywhere else, drops go
 * to whatever app is under the cursor.
 */
export function isNearDropCatch(
  cursor: { readonly x: number; readonly y: number },
  windowBounds: { readonly x: number; readonly y: number; readonly width: number },
  notchWidth: number,
  armed: boolean,
): boolean {
  const centerX = windowBounds.x + windowBounds.width / 2;
  const halfWidth = armed ? ISLAND_DROP_ZONES_WIDTH / 2 : notchWidth / 2 + ISLAND_DROP_ARM_SLOP;
  const height = armed ? ISLAND_DROP_CATCH_HEIGHT : ISLAND_DROP_ARM_HEIGHT;
  return (
    cursor.x >= centerX - halfWidth &&
    cursor.x <= centerX + halfWidth &&
    cursor.y >= windowBounds.y &&
    cursor.y <= windowBounds.y + height
  );
}

function svgMarkup(node: SvgNode): string {
  const attributes = Object.entries(node.attrs)
    .map(([key, value]) => `${key}="${value}"`)
    .join(" ");
  return `<${node.tag} ${attributes}>${node.children.map(svgMarkup).join("")}</${node.tag}>`;
}
function botFaces() {
  return MATTER_BOT_AVATAR_SHAPE_KEYS.map((_, shape) => {
    const tree = avatarTree(shape, "currentColor", 96, "island-face");
    tree.attrs.viewBox = "8 8 80 80";
    return svgMarkup(tree);
  });
}
/** What the island renderer may ask the main window to do; main-only actions never pass. */
const ISLAND_RENDERER_ACTION_TYPES: ReadonlySet<string> = new Set<IslandAction["type"]>([
  "global-voice-control",
  "open-thread",
  "open-bot",
  "stop-bot",
  "reply-bot",
  "submit-capture",
  "respond-approval",
  "respond-user-input",
  "dismiss-user-input",
  "approve-plan",
  "dismiss-done",
  "voice-start",
  "voice-stop",
  "voice-cancel",
  "update-draft",
  "assistant-open-voice-mode-modal",
  "open-voice-settings",
  "open-island-settings",
  "voice-session-mute",
  "voice-session-end",
  "voice-session-open-chat",
  "voice-session-approve",
  "voice-session-deny",
  "voice-session-cancel-launch",
  "voice-session-retry",
  "voice-session-open-mic-settings",
]);

export function isIslandRendererAction(raw: unknown): raw is IslandAction {
  if (
    typeof raw !== "object" ||
    raw === null ||
    !("type" in raw) ||
    typeof raw.type !== "string" ||
    !ISLAND_RENDERER_ACTION_TYPES.has(raw.type)
  )
    return false;
  if (raw.type === "global-voice-control")
    return (
      "sessionId" in raw &&
      typeof raw.sessionId === "string" &&
      "action" in raw &&
      typeof raw.action === "string" &&
      (["mute", "end", "retry", "settings", "open", "stop-speech"].includes(raw.action) ||
        (["open-work", "cancel-work"].includes(raw.action) &&
          "taskId" in raw &&
          typeof raw.taskId === "string"))
    );
  if (raw.type !== "open-bot" && raw.type !== "stop-bot" && raw.type !== "reply-bot") return true;
  if (!("key" in raw) || typeof raw.key !== "string" || !raw.key) return false;
  if (raw.type === "open-bot") return true;
  if (!("requestId" in raw) || typeof raw.requestId !== "string" || !raw.requestId) return false;
  return raw.type === "stop-bot"
    ? "runId" in raw && typeof raw.runId === "string" && !!raw.runId
    : "text" in raw && typeof raw.text === "string" && !!raw.text.trim() && raw.text.length <= 2000;
}

export interface IslandMonitorControllerOptions {
  readonly start: (
    modifier: MacSingleTapModifier,
    onEvent: (event: MacMonitorEvent) => void,
    onFailure: (error: Error) => void,
  ) => Promise<() => void>;
  readonly onEvent: (event: MacMonitorEvent) => void;
  readonly schedule?: (run: () => void, delayMs: number) => () => void;
  readonly now?: () => number;
}

/**
 * Owns the one modifier poller. Every start or stop bumps a generation, so a poller that finishes
 * starting after a newer request is stopped instead of leaking; a crashed poller restarts with
 * backoff.
 */
export function createIslandMonitorController(options: IslandMonitorControllerOptions) {
  const schedule =
    options.schedule ??
    ((run: () => void, delayMs: number) => {
      const timer = setTimeout(run, delayMs);
      return () => clearTimeout(timer);
    });
  const now = options.now ?? Date.now;
  let generation = 0;
  let stopPoller: (() => void) | null = null;
  let cancelRetry: (() => void) | null = null;
  let failures = 0;
  let readyAt: number | null = null;

  const launch = (modifier: MacSingleTapModifier, owner: number) => {
    const failed = () => {
      if (owner !== generation) return;
      stopPoller = null;
      if (readyAt !== null && now() - readyAt >= MONITOR_STABLE_MS) failures = 0;
      readyAt = null;
      const delay = Math.min(MONITOR_RETRY_MAX_MS, MONITOR_RETRY_BASE_MS * 2 ** failures);
      failures += 1;
      cancelRetry = schedule(() => {
        cancelRetry = null;
        if (owner === generation) launch(modifier, owner);
      }, delay);
    };
    void options.start(modifier, options.onEvent, failed).then((stop) => {
      if (owner !== generation) {
        stop();
        return;
      }
      stopPoller = stop;
      readyAt = now();
    }, failed);
  };

  const stop = () => {
    generation += 1;
    if (cancelRetry) {
      cancelRetry();
      cancelRetry = null;
    }
    if (stopPoller) {
      stopPoller();
      stopPoller = null;
    }
    readyAt = null;
  };

  return {
    start: (modifier: MacSingleTapModifier) => {
      stop();
      failures = 0;
      launch(modifier, generation);
    },
    stop,
  };
}

export function islandVoiceSnapshot(
  base: IslandSnapshot | null,
  global: MatterGlobalVoicePresentation | null,
): IslandSnapshot | null {
  if (!global) return base;
  const state = global.state;
  const work = base?.voiceWorkLabels ?? {
    review: "Review",
    cancelTask: "Cancel task",
    interrupt: "Interrupt",
    idleWarning: "Voice Mode ends in 30 seconds.",
    reconnecting: "Reconnecting… Some audio may be missing.",
    openChat: "Open chat",
  };
  const label =
    global.notice === "idle-warning"
      ? work.idleWarning
      : global.notice === "reconnecting"
        ? work.reconnecting
        : global.muted
          ? "Muted"
          : state === "listening" && global.inputMode === "ptt" && !global.held
            ? "Hold to speak"
            : state === "error"
              ? "Voice unavailable"
              : state === "receipt"
                ? "Delivery update"
                : state.charAt(0).toUpperCase() + state.slice(1);
  return {
    theme: base?.theme ?? "dark",
    mainWindowFocused: false,
    settings: {
      ...DEFAULT_ISLAND_SETTINGS,
      enabled: true,
      showNotifications: false,
      voiceOverlay: "island",
    },
    threads: [],
    selectedThread: null,
    canStartThread: false,
    canCreateTask: false,
    localEnvironmentId: null,
    voice: {
      phase: "idle",
      level: 0,
      previewCommitted: "",
      previewTentative: "",
      draftText: "",
      draftRevision: 0,
      error: null,
      available: false,
    },
    assistant: {
      mode: "voice-mode",
      phase: "idle",
      handsFreeActive: false,
      muted: false,
      speaking: false,
      outputLevel: 0,
      liveTranscript: "",
      statusLabel: null,
      lastReply: null,
      lastToolResults: [],
      recentTurns: [],
      activeBriefingLabel: null,
      pendingBriefingCount: 0,
      error: null,
    },
    voiceSession: {
      global: global.work
        ? { ...global, work: global.work.map((job) => withVoiceWorkTitle(job, base?.threads)) }
        : global,
      view: globalVoiceSessionView(global),
      label,
      labels: {
        work,
        mute: "Mute",
        unmute: "Unmute",
        openChat: "Open thread",
        end: "End",
        allow: "",
        deny: "",
        cancel: "",
        retry: "Retry",
        interrupted: "",
        openSettings: "Settings",
        micBlockedHelp: "",
        launchHint: "",
        keyReturn: "",
        keyEscape: "Escape",
        keyEndGesture: "",
      },
    },
  };
}
interface GlobalControls {
  control: (action: GlobalVoiceControl, sessionId: string, taskId?: string) => void;
  refresh: () => void;
}
export class DesktopIsland extends Context.Service<
  DesktopIsland,
  {
    readonly globalVoice: Effect.Effect<{
      readonly settings: () => IslandSettings;
      readonly setGlobalVoice: (view: MatterGlobalVoicePresentation | null) => void;
      readonly attachGlobalVoice: (controls: GlobalControls | null) => void;
      readonly openVoiceThread: (
        environmentId: string,
        threadId: string,
        requestId?: string,
      ) => void;
    }>;
    readonly syncSnapshot: (
      snapshot: IslandSnapshot,
      senderWebContentsId?: number,
    ) => Effect.Effect<void>;
    readonly updateSettings: (settings: IslandSettings) => Effect.Effect<void>;
    readonly openPanel: (options?: { readonly startVoice?: boolean }) => Effect.Effect<void>;
    readonly closePanel: () => Effect.Effect<void>;
  }
>()("@t3tools/desktop/island/DesktopIsland") {}

function computeNotchPlacement(isMac: boolean): ComputedIslandPlacement {
  const display =
    Electron.screen.getDisplayNearestPoint(Electron.screen.getCursorScreenPoint()) ??
    Electron.screen.getPrimaryDisplay();
  return computeIslandPlacement(display, isMac);
}

export const layer = Layer.effect(
  DesktopIsland,
  Effect.gen(function* () {
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    const isMac = environment.platform === "darwin";
    if (!isMac) {
      return DesktopIsland.of({
        globalVoice: Effect.succeed({
          settings: () => DEFAULT_ISLAND_SETTINGS,
          attachGlobalVoice: () => {},
          openVoiceThread: () => {},
          setGlobalVoice: () => {},
        }),
        syncSnapshot: Effect.fn("desktop.island.syncSnapshot")(function* () {}),
        updateSettings: Effect.fn("desktop.island.updateSettings")(function* () {}),
        openPanel: Effect.fn("desktop.island.openPanel")(function* () {}),
        closePanel: Effect.fn("desktop.island.closePanel")(function* () {}),
      });
    }
    const permissions = yield* MacPermissions;
    const runFork = Effect.runForkWith(yield* Effect.context<never>());
    const openMicrophoneSettings = () => void runFork(permissions.openSettings("microphone"));

    let islandWindow: Electron.BrowserWindow | null = null;
    let islandReady = false;
    let voice: MatterGlobalVoicePresentation | null = null;
    let controls: GlobalControls | null = null;
    let baseSnapshot: IslandSnapshot | null = null;
    let latestSnapshot: IslandSnapshot | null = null;
    let latestMetrics: IslandDisplayMetrics = {
      hasNotch: isMac,
      notchWidth: NOTCHED_DISPLAY_NOTCH_WIDTH,
      notchHeight: 32,
      windowWidth: ISLAND_WINDOW_WIDTH,
    };
    let currentSettings: IslandSettings = DEFAULT_ISLAND_SETTINGS;
    let shortcutsInitialized = false;
    let sessionSuspended = false;
    let screenListenerAttached = false;
    let forcedOpen = false;
    let pendingHide = false;
    let pendingHideTimer: ReturnType<typeof setTimeout> | null = null;
    let mainWebContentsId: number | null = null;
    let registeredGlobalShortcut: string | null = null;
    let modifierRouting = INITIAL_MODIFIER_ROUTING;
    let islandHoldTimer: ReturnType<typeof setTimeout> | null = null;
    let islandHoldStarted = false;
    let dragWatch: ReturnType<typeof setInterval> | null = null;
    let dragNear = false;

    const usable = (win: Electron.BrowserWindow | null): win is Electron.BrowserWindow =>
      win !== null && !win.isDestroyed();

    let pendingOpenCancel: (() => void) | null = null;
    const cancelPendingOpen = () => {
      pendingOpenCancel?.();
      pendingOpenCancel = null;
    };

    const clearPendingHide = () => {
      pendingHide = false;
      if (pendingHideTimer !== null) {
        clearTimeout(pendingHideTimer);
        pendingHideTimer = null;
      }
    };

    const completeDeferredHide = () => {
      clearPendingHide();
      if (usable(islandWindow) && islandWindow.isVisible()) {
        islandWindow.setIgnoreMouseEvents(true, { forward: true });
        islandWindow.hide();
      }
    };

    const scheduleDeferredHide = () => {
      if (!usable(islandWindow) || !islandWindow.isVisible()) return;
      islandWindow.setIgnoreMouseEvents(true, { forward: true });
      if (pendingHide) return;
      pendingHide = true;
      pendingHideTimer = setTimeout(() => {
        if (pendingHide) completeDeferredHide();
      }, HIDE_FALLBACK_TIMEOUT_MS);
    };

    const findMainWindow = (): Electron.BrowserWindow | null => {
      if (mainWebContentsId !== null) {
        const wc = Electron.webContents.fromId(mainWebContentsId);
        if (wc && !wc.isDestroyed()) {
          const owner = Electron.BrowserWindow.fromWebContents(wc);
          if (owner && !owner.isDestroyed() && owner !== islandWindow) return owner;
        }
      }
      return (
        Electron.BrowserWindow.getAllWindows().find(
          (candidate) => candidate !== islandWindow && !candidate.isDestroyed(),
        ) ?? null
      );
    };

    const sendToMainRenderer = (action: IslandAction) => {
      const mainWindow = findMainWindow();
      if (usable(mainWindow)) mainWindow.webContents.send(ISLAND_ACTION_CHANNEL, action);
    };

    const revealMainWindow = () => {
      const mainWindow = findMainWindow();
      if (!usable(mainWindow)) return;
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    };

    const sendCommandToIsland = (command: IslandWindowCommand) => {
      if (usable(islandWindow) && islandReady) {
        islandWindow.webContents.send(ISLAND_EXPAND_REQUEST_CHANNEL, command);
      }
    };

    const repositionIsland = () => {
      const placement = computeNotchPlacement(isMac);
      latestMetrics = placement.metrics;
      if (!usable(islandWindow)) return;
      islandWindow.setBounds(placement.bounds, false);
      if (islandReady) {
        islandWindow.webContents.send(ISLAND_DISPLAY_METRICS_CHANNEL, placement.metrics);
      }
    };

    const ensureScreenListener = () => {
      if (screenListenerAttached) return;
      screenListenerAttached = true;
      Electron.screen.on("display-metrics-changed", repositionIsland);
      Electron.screen.on("display-added", repositionIsland);
      Electron.screen.on("display-removed", repositionIsland);
    };

    const ensureIslandWindow = (): Electron.BrowserWindow => {
      ensureScreenListener();
      if (usable(islandWindow)) return islandWindow;
      const preloadPath = environment.path.join(environment.dirname, "island-preload.cjs");
      const placement = computeNotchPlacement(isMac);
      latestMetrics = placement.metrics;
      const win = new Electron.BrowserWindow(
        buildIslandWindowOptions(placement.bounds, preloadPath, isMac),
      );

      if (isMac) {
        win.setAlwaysOnTop(true, "screen-saver", 1);
        win.setVisibleOnAllWorkspaces(true, {
          visibleOnFullScreen: true,
          skipTransformProcessType: true,
        });
      } else {
        win.setAlwaysOnTop(true, "floating");
      }
      win.setBounds(placement.bounds, false);
      win.setIgnoreMouseEvents(true, { forward: true });
      // A file dropped outside the drop zones must never navigate the island away.
      win.webContents.on("will-navigate", (event) => event.preventDefault());
      win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));

      islandReady = false;
      win.webContents.on("did-start-loading", () => {
        islandReady = false;
      });
      win.webContents.on("did-finish-load", () => {
        islandReady = true;
        if (!win.isDestroyed()) {
          win.webContents.send(ISLAND_DISPLAY_METRICS_CHANNEL, latestMetrics);
          if (latestSnapshot) win.webContents.send(ISLAND_SNAPSHOT_CHANNEL, latestSnapshot);
        }
      });

      win.webContents.on("render-process-gone", () => {
        if (islandWindow === win) {
          cancelPendingOpen();
          sendToMainRenderer({ type: "panel-focus", focused: false });
          clearPendingHide();
          islandWindow = null;
          islandReady = false;
          forcedOpen = false;
        }
        if (voice) controls?.control("end", voice.sessionId);
        if (!win.isDestroyed()) win.destroy();
      });
      win.on("closed", () => {
        if (islandWindow === win) {
          cancelPendingOpen();
          sendToMainRenderer({ type: "panel-focus", focused: false });
          clearPendingHide();
          islandWindow = null;
          islandReady = false;
          forcedOpen = false;
          if (voice) controls?.control("end", voice.sessionId);
        }
      });

      void win.loadURL(
        `data:text/html;charset=utf-8,${encodeURIComponent(buildIslandHtml(botFaces()))}`,
      );
      islandWindow = win;
      return win;
    };

    const syncVisibility = () => {
      if ((!currentSettings.enabled || !latestSnapshot) && !voice) {
        clearPendingHide();
        if (usable(islandWindow) && islandWindow.isVisible()) {
          islandWindow.setIgnoreMouseEvents(true, { forward: true });
          islandWindow.hide();
        }
        return;
      }
      const placement = computeNotchPlacement(isMac);
      latestMetrics = placement.metrics;
      const keepAlive =
        !!voice ||
        shouldKeepIslandWindowAlive(
          latestSnapshot,
          forcedOpen || dragNear,
          placement.metrics.hasNotch,
          Date.now(),
        );
      if (keepAlive) {
        clearPendingHide();
        const win = ensureIslandWindow();
        if (voice && win.isFocusable()) win.setFocusable(false);
        if (!win.isVisible()) {
          repositionIsland();
          win.showInactive();
          // Re-apply bounds after show so macOS never clamps y down to workArea.y.
          repositionIsland();
        }
      } else {
        scheduleDeferredHide();
      }
    };

    const focusIsland = () => {
      if (voice) return;
      if (!usable(islandWindow)) return;
      clearPendingHide();
      forcedOpen = true;
      islandWindow.setIgnoreMouseEvents(false);
      void focusIslandWithoutActivating(islandWindow, isMac).then(() => repositionIsland());
    };

    /** Hands keyboard focus back to whatever app had it, without hiding the island for long. */
    const releaseIslandFocus = () => {
      cancelPendingOpen();
      sendToMainRenderer({ type: "panel-focus", focused: false });
      forcedOpen = false;
      if (!usable(islandWindow)) return;
      islandWindow.setIgnoreMouseEvents(true, { forward: true });
      if (islandWindow.isFocused()) {
        islandWindow.hide();
        islandWindow.showInactive();
        repositionIsland();
      }
      syncVisibility();
    };

    const openIsland = (reason: "shortcut" | "settings") => {
      if (voice) return;
      if (!currentSettings.enabled) return;
      clearPendingHide();
      cancelPendingOpen();
      const win = ensureIslandWindow();
      forcedOpen = true;
      repositionIsland();
      win.setIgnoreMouseEvents(false);
      const dispatch = () => {
        pendingOpenCancel = null;
        if (
          voice ||
          !forcedOpen ||
          !currentSettings.enabled ||
          islandWindow !== win ||
          win.isDestroyed()
        )
          return;
        sendCommandToIsland({ type: "open", reason });
        void focusIslandWithoutActivating(win, isMac).then(() => {
          if (!win.isDestroyed() && islandWindow === win) repositionIsland();
        });
      };
      if (islandReady) dispatch();
      else {
        win.webContents.once("did-finish-load", dispatch);
        pendingOpenCancel = () => {
          if (!win.isDestroyed()) win.webContents.removeListener("did-finish-load", dispatch);
        };
      }
    };

    const toggleIsland = () => {
      if (usable(islandWindow) && islandWindow.isFocused() && forcedOpen) {
        sendCommandToIsland({ type: "close-panel" });
        releaseIslandFocus();
        return;
      }
      openIsland("shortcut");
    };

    const clearIslandHold = () => {
      if (islandHoldTimer !== null) {
        clearTimeout(islandHoldTimer);
        islandHoldTimer = null;
      }
    };

    const deliverHold = (target: "main" | "island", phase: ComposerDictationHoldPhase) => {
      if (target === "main") {
        sendToMainRenderer({ type: "composer-dictation-hold", phase });
        return;
      }
      if (phase === "start") {
        clearIslandHold();
        islandHoldStarted = false;
        islandHoldTimer = setTimeout(() => {
          islandHoldTimer = null;
          islandHoldStarted = true;
          sendCommandToIsland({ type: "dictation-hold", phase: "start" });
        }, ISLAND_HOLD_START_DELAY_MS);
        return;
      }
      clearIslandHold();
      if (islandHoldStarted) sendCommandToIsland({ type: "dictation-hold", phase });
      islandHoldStarted = false;
    };

    const focusedModifierTarget = () => {
      const focusedWindow = Electron.BrowserWindow.getFocusedWindow();
      if (focusedWindow === null) return "none" as const;
      if (focusedWindow === islandWindow)
        return forcedOpen ? ("island" as const) : ("none" as const);
      return focusedWindow === findMainWindow() ? ("main" as const) : ("none" as const);
    };

    const stopDragWatch = () => {
      if (dragWatch !== null) {
        clearInterval(dragWatch);
        dragWatch = null;
      }
    };

    const onDragEvent = (event: "drag-start" | "drag-end") => {
      if (!currentSettings.enabled) return;
      if (event === "drag-end") {
        stopDragWatch();
        const wasNear = dragNear;
        dragNear = false;
        // Always: the page may have shown the zones from its own dragenter.
        sendCommandToIsland({ type: "drag", phase: "end" });
        if (wasNear) {
          if (usable(islandWindow) && !forcedOpen) {
            islandWindow.setIgnoreMouseEvents(true, { forward: true });
          }
          syncVisibility();
        }
        return;
      }
      stopDragWatch();
      // Polls only while a drag is in flight; the island window becomes a drop target at the notch.
      dragWatch = setInterval(() => {
        // Test the window where it is; a hidden one shows on the cursor's display.
        const shown = usable(islandWindow) && islandWindow.isVisible() ? islandWindow : null;
        const placement = computeNotchPlacement(isMac);
        const near = isNearDropCatch(
          Electron.screen.getCursorScreenPoint(),
          shown ? shown.getBounds() : placement.bounds,
          shown ? latestMetrics.notchWidth : placement.metrics.notchWidth,
          dragNear,
        );
        if (near === dragNear) return;
        dragNear = near;
        if (near) {
          syncVisibility();
          if (usable(islandWindow)) islandWindow.setIgnoreMouseEvents(false);
          sendCommandToIsland({ type: "drag", phase: "near" });
        } else {
          if (usable(islandWindow) && !forcedOpen) {
            islandWindow.setIgnoreMouseEvents(true, { forward: true });
          }
          sendCommandToIsland({ type: "drag", phase: "away" });
          syncVisibility();
        }
      }, DRAG_WATCH_INTERVAL_MS);
    };

    const onMonitorEvent = (event: MacMonitorEvent) => {
      if (voice && !modifierRouting.holdTarget) return;
      if (isMacDragEvent(event)) {
        onDragEvent(event);
        return;
      }
      const routed = routeModifierEvent(
        modifierRouting,
        event,
        focusedModifierTarget(),
        Date.now(),
      );
      modifierRouting = routed.state;
      for (const resolved of routed.events) {
        if (resolved.kind === "toggle") toggleIsland();
        else deliverHold(resolved.target, resolved.phase);
      }
    };

    const monitor = createIslandMonitorController({
      start: startMacSingleTapModifierMonitor,
      onEvent: (event) => onMonitorEvent(event),
    });

    const stopShortcuts = () => {
      if (modifierRouting.holdTarget) onMonitorEvent("hold-cancel");
      modifierRouting = INITIAL_MODIFIER_ROUTING;
      stopDragWatch();
      monitor.stop();
      if (dragNear) {
        dragNear = false;
        sendCommandToIsland({ type: "drag", phase: "end" });
        if (usable(islandWindow) && !forcedOpen) {
          islandWindow.setIgnoreMouseEvents(true, { forward: true });
        }
      }
      if (registeredGlobalShortcut) {
        try {
          Electron.globalShortcut.unregister(registeredGlobalShortcut);
        } catch {}
        registeredGlobalShortcut = null;
      }
    };

    const applyShortcuts = (settings: IslandSettings) => {
      shortcutsInitialized = true;
      stopShortcuts();
      if (!settings.enabled || sessionSuspended) return;

      // The poller also reports drags, but runs only for a modifier shortcut: no idle CPU otherwise.
      if (isMac && (settings.shortcut === "control" || settings.shortcut === "option")) {
        monitor.start(settings.shortcut);
      }
      if (settings.shortcut === "command-shift-space") {
        try {
          if (Electron.globalShortcut.register(ISLAND_FALLBACK_SHORTCUT, toggleIsland)) {
            registeredGlobalShortcut = ISLAND_FALLBACK_SHORTCUT;
          }
        } catch {}
      }
    };

    const fromIsland = (event: Electron.IpcMainEvent): Electron.BrowserWindow | null =>
      usable(islandWindow) && event.sender === islandWindow.webContents ? islandWindow : null;

    const onIslandAction = (event: Electron.IpcMainEvent, rawAction: unknown) => {
      if (!fromIsland(event) || !isIslandRendererAction(rawAction)) return;
      const action = rawAction;
      if (action.type === "global-voice-control") {
        if (voice?.sessionId === action.sessionId)
          controls?.control(action.action, action.sessionId, action.taskId);
        return;
      }
      if (voice) return;
      if (action.type === "voice-session-open-mic-settings") {
        openMicrophoneSettings();
        return;
      }
      if (
        action.type === "voice-session-open-chat" ||
        action.type === "open-thread" ||
        action.type === "open-bot" ||
        action.type === "open-voice-settings" ||
        action.type === "open-island-settings" ||
        action.type === "assistant-open-voice-mode-modal"
      ) {
        forcedOpen = false;
        syncVisibility();
        revealMainWindow();
      }
      sendToMainRenderer(action);
    };

    const onMousePassthrough = (event: Electron.IpcMainEvent, ignore: unknown) => {
      const win = fromIsland(event);
      if (!win) return;
      // A drag near the notch keeps the window a drop target whatever the hit test says.
      if (ignore === true && !dragNear) win.setIgnoreMouseEvents(true, { forward: true });
      else win.setIgnoreMouseEvents(false);
    };

    const onFocusWindow = (event: Electron.IpcMainEvent) => {
      if (voice || !fromIsland(event)) return;
      focusIsland();
      sendToMainRenderer({ type: "panel-focus", focused: true });
    };

    const onReleaseFocus = (event: Electron.IpcMainEvent) => {
      if (!voice && fromIsland(event)) releaseIslandFocus();
    };

    const onAnimationIdle = (event: Electron.IpcMainEvent) => {
      if (!fromIsland(event)) return;
      if (pendingHide) {
        completeDeferredHide();
        return;
      }
      // A ✓ that expired without a new snapshot: check again whether the window should stay.
      syncVisibility();
    };

    const onContextMenu = (event: Electron.IpcMainEvent) => {
      const win = fromIsland(event);
      if (!win) return;
      if (voice) return;
      const toMain = (action: IslandAction) => () => {
        forcedOpen = false;
        syncVisibility();
        revealMainWindow();
        sendToMainRenderer(action);
      };
      Electron.Menu.buildFromTemplate([
        { label: "Open Matter", click: () => revealMainWindow() },
        { label: "Open Voice Mode", click: toMain({ type: "assistant-open-voice-mode-modal" }) },
        { label: "Island settings…", click: toMain({ type: "open-island-settings" }) },
        { type: "separator" },
        {
          label: "Close Island",
          click: () => {
            sendCommandToIsland({ type: "close-panel" });
            releaseIslandFocus();
          },
        },
      ]).popup({ window: win });
    };

    const onSessionSuspend = () => {
      sessionSuspended = true;
      stopShortcuts();
    };
    const onSessionResume = () => {
      sessionSuspended = false;
      if (shortcutsInitialized) applyShortcuts(currentSettings);
    };

    Electron.powerMonitor.on("suspend", onSessionSuspend);
    Electron.powerMonitor.on("lock-screen", onSessionSuspend);
    Electron.powerMonitor.on("resume", onSessionResume);
    Electron.powerMonitor.on("unlock-screen", onSessionResume);

    Electron.ipcMain.on(ISLAND_ACTION_CHANNEL, onIslandAction);
    Electron.ipcMain.on(ISLAND_SET_MOUSE_PASSTHROUGH_CHANNEL, onMousePassthrough);
    Electron.ipcMain.on(ISLAND_FOCUS_WINDOW_CHANNEL, onFocusWindow);
    Electron.ipcMain.on(ISLAND_RELEASE_FOCUS_CHANNEL, onReleaseFocus);
    Electron.ipcMain.on(ISLAND_CONTEXT_MENU_CHANNEL, onContextMenu);
    Electron.ipcMain.on(ISLAND_ANIMATION_IDLE_CHANNEL, onAnimationIdle);

    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        cancelPendingOpen();
        clearPendingHide();
        clearIslandHold();
        stopShortcuts();
        Electron.powerMonitor.removeListener("suspend", onSessionSuspend);
        Electron.powerMonitor.removeListener("lock-screen", onSessionSuspend);
        Electron.powerMonitor.removeListener("resume", onSessionResume);
        Electron.powerMonitor.removeListener("unlock-screen", onSessionResume);
        Electron.ipcMain.removeListener(ISLAND_ACTION_CHANNEL, onIslandAction);
        Electron.ipcMain.removeListener(ISLAND_SET_MOUSE_PASSTHROUGH_CHANNEL, onMousePassthrough);
        Electron.ipcMain.removeListener(ISLAND_FOCUS_WINDOW_CHANNEL, onFocusWindow);
        Electron.ipcMain.removeListener(ISLAND_RELEASE_FOCUS_CHANNEL, onReleaseFocus);
        Electron.ipcMain.removeListener(ISLAND_CONTEXT_MENU_CHANNEL, onContextMenu);
        Electron.ipcMain.removeListener(ISLAND_ANIMATION_IDLE_CHANNEL, onAnimationIdle);
        if (screenListenerAttached) {
          Electron.screen.removeListener("display-metrics-changed", repositionIsland);
          Electron.screen.removeListener("display-added", repositionIsland);
          Electron.screen.removeListener("display-removed", repositionIsland);
        }
        if (usable(islandWindow)) islandWindow.destroy();
        islandWindow = null;
      }),
    );

    const publish = (visibility = true) => {
      latestSnapshot = islandVoiceSnapshot(baseSnapshot, voice);
      if (usable(islandWindow) && islandReady && latestSnapshot)
        islandWindow.webContents.send(ISLAND_SNAPSHOT_CHANNEL, latestSnapshot);
      if (visibility || !usable(islandWindow)) syncVisibility();
    };
    return DesktopIsland.of({
      globalVoice: Effect.succeed({
        settings: () => currentSettings,
        attachGlobalVoice(next) {
          controls = next;
        },
        openVoiceThread(environmentId, threadId, requestId) {
          revealMainWindow();
          sendToMainRenderer({
            type: "open-thread",
            environmentId,
            threadId,
            ...(requestId ? { requestId } : {}),
          });
        },
        setGlobalVoice(next) {
          const changed = !!next !== !!voice;
          voice = next;
          if (changed) {
            if (voice) {
              cancelPendingOpen();
              forcedOpen = false;
            }
            stopDragWatch();
            dragNear = false;
            if (usable(islandWindow)) {
              islandWindow.setIgnoreMouseEvents(true, { forward: true });
              if (voice && islandWindow.isFocused()) islandWindow.hide();
              islandWindow.setFocusable(!voice);
            }
          }
          publish(changed);
        },
      }),
      syncSnapshot: Effect.fn("desktop.island.syncSnapshot")(
        function* (snapshot, senderWebContentsId) {
          yield* Effect.sync(() => {
            if (senderWebContentsId !== undefined) mainWebContentsId = senderWebContentsId;
            baseSnapshot = snapshot;
            const shortcutsChanged =
              !shortcutsInitialized ||
              snapshot.settings.enabled !== currentSettings.enabled ||
              snapshot.settings.shortcut !== currentSettings.shortcut;
            currentSettings = snapshot.settings;
            if (!currentSettings.enabled) {
              cancelPendingOpen();
              forcedOpen = false;
            }
            if (shortcutsChanged) {
              applyShortcuts(currentSettings);
              controls?.refresh();
            }
            publish();
          });
        },
      ),
      updateSettings: Effect.fn("desktop.island.updateSettings")(function* (settings) {
        yield* Effect.sync(() => {
          // Voice sliders call this on every step; only a shortcut change restarts the poller.
          const shortcutsChanged =
            !shortcutsInitialized ||
            settings.enabled !== currentSettings.enabled ||
            settings.shortcut !== currentSettings.shortcut;
          currentSettings = settings;
          if (!settings.enabled) {
            cancelPendingOpen();
            forcedOpen = false;
          }
          if (baseSnapshot) baseSnapshot = { ...baseSnapshot, settings };
          if (shortcutsChanged) {
            applyShortcuts(settings);
            controls?.refresh();
          }
          syncVisibility();
        });
      }),
      openPanel: Effect.fn("desktop.island.openPanel")(function* () {
        yield* Effect.sync(() => openIsland("settings"));
      }),
      closePanel: Effect.fn("desktop.island.closePanel")(function* () {
        yield* Effect.sync(() => {
          if (voice) return;
          sendCommandToIsland({ type: "close-panel" });
          releaseIslandFocus();
        });
      }),
    });
  }),
);
