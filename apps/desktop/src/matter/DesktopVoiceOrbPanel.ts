// oxlint-disable effecttsgo/global-timers -- Electron IPC and window events run outside Effect fibers.
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Electron from "electron";

import {
  VOICE_ORB_PANEL_ACTION_CHANNEL,
  VOICE_ORB_PANEL_DEFAULT_HEIGHT,
  VOICE_ORB_PANEL_LAYOUT_CHANNEL,
  VOICE_ORB_PANEL_RENDERER_ACTION_CHANNEL,
  VOICE_ORB_PANEL_SNAPSHOT_CHANNEL,
  VOICE_ORB_PANEL_SYNC_CHANNEL,
  isVoiceOrbPanelAction,
  voiceOrbPanelActionRevealsMain,
  voiceOrbPanelBounds,
} from "../../../../matter/voice-assistant/voiceOrbPanel.ts";
import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import { getDesktopOrigin } from "../electron/ElectronProtocol.ts";
import { ElectronWindow } from "../electron/ElectronWindow.ts";
import { DesktopIpcUntrustedSenderError } from "../ipc/DesktopIpc.ts";

/** A panel hidden this long is closed, so its renderer process doesn't sit idle all day. */
const DESTROY_HIDDEN_AFTER_MS = 120_000;

function buildVoiceOrbPanelWindowOptions(
  bounds: Electron.Rectangle,
  preloadPath: string,
  isMac: boolean,
): Electron.BrowserWindowConstructorOptions {
  return {
    ...bounds,
    show: false,
    frame: false,
    transparent: true,
    // The card draws its own shadow.
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    acceptFirstMouse: true,
    backgroundColor: "#00000000",
    ...(isMac
      ? {
          // NSPanel with the non-activating style mask: a click never activates Matter or
          // switches Spaces (see IslandMacPanel.ts).
          type: "panel" as const,
          roundedCorners: false,
          hiddenInMissionControl: true,
        }
      : {}),
    webPreferences: {
      preload: preloadPath,
      // On: hiding the window must reach the page as `visibilitychange`, which stops the orb.
      backgroundThrottling: true,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  };
}

/**
 * Voice Mode's floating orb over other apps: a small always-on-top panel at the bottom of the
 * screen, drawn by the web app's `voice-overlay.html` from snapshots the main renderer pushes.
 * Shown only while the main renderer sends a snapshot and Matter's window is not in front.
 */
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    const isMac = environment.platform === "darwin";
    if (!isMac) return;
    const windows = yield* ElectronWindow;
    const runPromise = Effect.runPromiseWith(yield* Effect.context<never>());
    const pageUrl = `${getDesktopOrigin(environment.isDevelopment)}/voice-overlay.html`;
    const preloadPath = environment.path.join(environment.dirname, "voice-orb-panel-preload.cjs");

    let panel: Electron.BrowserWindow | null = null;
    let ready = false;
    /** The renderer's `VoiceOverlaySnapshot`, forwarded as is; null while the panel should hide. */
    let latest: object | null = null;
    let height = VOICE_ORB_PANEL_DEFAULT_HEIGHT;
    let workArea: Electron.Rectangle | null = null;
    let mainWebContentsId: number | null = null;
    let destroyTimer: ReturnType<typeof setTimeout> | null = null;
    let screenListening = false;
    // macOS only: Matter's window counts as in front while Matter is the active app, even when
    // the Island holds key status over it.
    let appActive = Electron.BrowserWindow.getFocusedWindow() !== null;

    const usable = (win: Electron.BrowserWindow | null): win is Electron.BrowserWindow =>
      win !== null && !win.isDestroyed();

    const findMainWindow = (): Electron.BrowserWindow | null => {
      if (mainWebContentsId === null) return null;
      const contents = Electron.webContents.fromId(mainWebContentsId);
      if (!contents || contents.isDestroyed()) return null;
      const owner = Electron.BrowserWindow.fromWebContents(contents);
      return usable(owner) && owner !== panel ? owner : null;
    };

    const mainInFront = (): boolean => {
      const main = findMainWindow();
      if (!main) return false;
      if (main.isFocused()) return true;
      return isMac && appActive && main.isVisible() && !main.isMinimized();
    };

    const clearDestroyTimer = () => {
      if (destroyTimer !== null) clearTimeout(destroyTimer);
      destroyTimer = null;
    };

    const place = () => {
      if (!usable(panel)) return;
      workArea ??= Electron.screen.getDisplayNearestPoint(
        Electron.screen.getCursorScreenPoint(),
      ).workArea;
      panel.setBounds(voiceOrbPanelBounds(workArea, height), false);
    };

    const onDisplaysChanged = () => {
      if (!usable(panel) || !panel.isVisible()) return;
      workArea = null;
      place();
    };

    const send = () => {
      if (usable(panel) && ready && latest) {
        panel.webContents.send(VOICE_ORB_PANEL_SNAPSHOT_CHANNEL, latest);
      }
    };

    const ensurePanel = (): Electron.BrowserWindow => {
      if (usable(panel)) return panel;
      if (!screenListening) {
        screenListening = true;
        Electron.screen.on("display-metrics-changed", onDisplaysChanged);
        Electron.screen.on("display-added", onDisplaysChanged);
        Electron.screen.on("display-removed", onDisplaysChanged);
      }
      const area = Electron.screen.getDisplayNearestPoint(
        Electron.screen.getCursorScreenPoint(),
      ).workArea;
      const win = new Electron.BrowserWindow(
        buildVoiceOrbPanelWindowOptions(voiceOrbPanelBounds(area, height), preloadPath, isMac),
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
      // Clicks above the card (its tooltip room) reach the app below until the pointer is on it.
      win.setIgnoreMouseEvents(true, { forward: true });
      win.webContents.on("will-navigate", (event) => event.preventDefault());
      win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      ready = false;
      win.webContents.once("did-finish-load", () => {
        ready = true;
        send();
      });
      win.on("closed", () => {
        if (panel === win) {
          panel = null;
          ready = false;
        }
      });
      void win.loadURL(pageUrl).catch(() => undefined);
      panel = win;
      return win;
    };

    const hide = () => {
      if (!usable(panel) || !panel.isVisible()) return;
      panel.setIgnoreMouseEvents(true, { forward: true });
      panel.hide();
      clearDestroyTimer();
      destroyTimer = setTimeout(() => {
        destroyTimer = null;
        if (usable(panel) && !panel.isVisible()) panel.destroy();
      }, DESTROY_HIDDEN_AFTER_MS);
    };

    const sync = () => {
      if (latest === null || mainInFront()) {
        hide();
        return;
      }
      clearDestroyTimer();
      const win = ensurePanel();
      send();
      if (!win.isVisible()) {
        workArea = null;
        place();
        win.showInactive();
        // Again after showing: macOS may adjust a window's frame as it orders in.
        place();
      }
    };

    const revealMainWindow = () => {
      const main = findMainWindow();
      if (!main) return;
      if (main.isMinimized()) main.restore();
      main.show();
      main.focus();
    };

    const fromPanel = (event: Pick<Electron.IpcMainEvent, "sender">) =>
      usable(panel) && event.sender === panel.webContents;

    const onAction = (event: Electron.IpcMainEvent, raw: unknown) => {
      if (
        !fromPanel(event) ||
        !latest ||
        !("epoch" in latest) ||
        !raw ||
        typeof raw !== "object" ||
        !("epoch" in raw) ||
        raw.epoch !== latest.epoch ||
        !("action" in raw)
      )
        return;
      if (raw.action !== "stop-speech") {
        if (!isVoiceOrbPanelAction(raw.action)) return;
        if (voiceOrbPanelActionRevealsMain(raw.action)) revealMainWindow();
      }
      const main = findMainWindow();
      if (main) main.webContents.send(VOICE_ORB_PANEL_RENDERER_ACTION_CHANNEL, raw);
    };

    const onLayout = (event: Electron.IpcMainEvent, raw: unknown) => {
      if (!fromPanel(event) || typeof raw !== "object" || raw === null) return;
      const layout = raw as { readonly height?: unknown; readonly interactive?: unknown };
      if (typeof layout.interactive === "boolean" && usable(panel)) {
        if (layout.interactive) panel.setIgnoreMouseEvents(false);
        else panel.setIgnoreMouseEvents(true, { forward: true });
      }
      if (
        typeof layout.height === "number" &&
        Number.isFinite(layout.height) &&
        Math.round(layout.height) !== height
      ) {
        height = Math.round(layout.height);
        if (usable(panel) && panel.isVisible()) place();
      }
    };

    const onWindowFocus = (_event: Electron.Event, win: Electron.BrowserWindow) => {
      if (win === findMainWindow()) hide();
    };
    const onBecomeActive = () => {
      appActive = true;
      if (mainInFront()) hide();
    };
    const onResignActive = () => {
      appActive = false;
    };

    Electron.ipcMain.handle(VOICE_ORB_PANEL_SYNC_CHANNEL, async (event, raw: unknown) => {
      const main = Option.getOrNull(await runPromise(windows.main));
      if (
        !main ||
        main.isDestroyed() ||
        main.webContents !== event.sender ||
        main.webContents.id !== event.sender.id ||
        event.senderFrame !== main.webContents.mainFrame ||
        fromPanel(event)
      ) {
        throw new DesktopIpcUntrustedSenderError({ channel: VOICE_ORB_PANEL_SYNC_CHANNEL });
      }
      mainWebContentsId = main.webContents.id;
      latest = typeof raw === "object" && raw !== null && !Array.isArray(raw) ? raw : null;
      sync();
    });
    Electron.ipcMain.on(VOICE_ORB_PANEL_ACTION_CHANNEL, onAction);
    Electron.ipcMain.on(VOICE_ORB_PANEL_LAYOUT_CHANNEL, onLayout);
    Electron.app.on("browser-window-focus", onWindowFocus);
    Electron.app.on("did-become-active", onBecomeActive);
    Electron.app.on("did-resign-active", onResignActive);

    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        clearDestroyTimer();
        Electron.ipcMain.removeHandler(VOICE_ORB_PANEL_SYNC_CHANNEL);
        Electron.ipcMain.removeListener(VOICE_ORB_PANEL_ACTION_CHANNEL, onAction);
        Electron.ipcMain.removeListener(VOICE_ORB_PANEL_LAYOUT_CHANNEL, onLayout);
        Electron.app.removeListener("browser-window-focus", onWindowFocus);
        Electron.app.removeListener("did-become-active", onBecomeActive);
        Electron.app.removeListener("did-resign-active", onResignActive);
        if (screenListening) {
          Electron.screen.removeListener("display-metrics-changed", onDisplaysChanged);
          Electron.screen.removeListener("display-added", onDisplaysChanged);
          Electron.screen.removeListener("display-removed", onDisplaysChanged);
        }
        if (usable(panel)) panel.destroy();
        panel = null;
      }),
    );
  }),
);
