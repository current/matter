// oxlint-disable effecttsgo/global-fetch -- The bridge's connect callback runs outside Effect, from the helper's hotkey.
import { PRIMARY_LOCAL_ENVIRONMENT_ID } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Electron from "electron";

import {
  createVoiceRuntimeBridge,
  type VoiceBridgeEvent,
} from "../../../../matter/voice-assistant/runtimeBridge.ts";
import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as DesktopBackendPool from "../backend/DesktopBackendPool.ts";
import * as DesktopLocalEnvironmentAuth from "../backend/DesktopLocalEnvironmentAuth.ts";

/** Main → renderer: `VoiceBridgeEvent`s for the Voice Mode bar and its latency readout. */
const VOICE_RUNTIME_EVENT_CHANNEL = "desktop:voice-runtime-event";
/** Renderer → main: start, stop, cancel, cancel-launch, ptt-end, open-mic-settings, overlay-shown. */
const VOICE_RUNTIME_COMMAND_CHANNEL = "desktop:voice-runtime-command";
const MIC_PRIVACY_SETTINGS_URL =
  "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone";

type VoiceRuntimeCommand =
  | {
      readonly type: "start";
      readonly mode: "handsfree" | "ptt";
      readonly activeThreadId?: string | null;
    }
  | { readonly type: "stop" }
  | { readonly type: "cancel" }
  | { readonly type: "cancel-launch" }
  | { readonly type: "ptt-end" }
  | { readonly type: "open-mic-settings" }
  | { readonly type: "overlay-shown"; readonly at: number }
  | { readonly type: "status" };

/**
 * Voice Mode's native runtime on macOS: the `matter-voice` helper for audio, hotkey and Mac actions,
 * talking to the local server's runtime socket. Elsewhere, and without the helper, the renderer
 * keeps the browser pipeline.
 */
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    if (environment.platform !== "darwin") return;
    const fileSystem = yield* FileSystem.FileSystem;
    const auth = yield* DesktopLocalEnvironmentAuth.DesktopLocalEnvironmentAuth;
    const pool = yield* DesktopBackendPool.DesktopBackendPool;

    const helperPath = environment.isPackaged
      ? environment.path.join(environment.resourcesPath, "matter-voice", "matter-voice")
      : environment.path.join(
          environment.rootDir,
          "matter",
          "voice-native",
          "build",
          environment.processArch,
          "matter-voice",
        );
    if (!(yield* fileSystem.exists(helperPath).pipe(Effect.orElseSucceed(() => false)))) {
      yield* Effect.logInfo(
        "Voice Mode helper is not built; the renderer keeps the browser pipeline.",
        {
          helperPath,
        },
      );
      Electron.ipcMain.handle(VOICE_RUNTIME_COMMAND_CHANNEL, () => ({
        available: false,
        status: null,
      }));
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => Electron.ipcMain.removeHandler(VOICE_RUNTIME_COMMAND_CHANNEL)),
      );
      return;
    }

    const runPromise = Effect.runPromiseWith(yield* Effect.context<never>());
    const httpBaseUrl = Effect.gen(function* () {
      const primary = (yield* pool.list).find(
        (instance) => instance.id === PRIMARY_LOCAL_ENVIRONMENT_ID,
      );
      const config = primary ? yield* primary.currentConfig : Option.none();
      return Option.isSome(config) ? config.value.httpBaseUrl : null;
    });
    const connect = async () => {
      const [token, base] = await Promise.all([
        runPromise(auth.getBearerToken),
        runPromise(httpBaseUrl),
      ]);
      if (base === null) throw new Error("the local server isn't running");
      const response = await fetch(new URL("/api/auth/websocket-ticket/media", base), {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
      });
      if (!response.ok) throw new Error(`ticket request failed (${response.status})`);
      const { ticket } = (await response.json()) as { ticket: string };
      const url = new URL("/api/mattr/voice-assistant/runtime", base);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      url.searchParams.set("wsTicket", ticket);
      return url.href;
    };

    let lastStatus: VoiceBridgeEvent | null = null;
    const broadcast = (event: VoiceBridgeEvent) => {
      if (event.type === "status") lastStatus = event;
      for (const window of Electron.BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed()) window.webContents.send(VOICE_RUNTIME_EVENT_CHANNEL, event);
      }
    };

    // Dev and bench runs without a person at the Mac: a WAV stands in for the mic, replies are silent.
    const hostEnvironment = yield* HostProcess.Environment;
    const injectSetting = hostEnvironment.MATTER_VOICE_INJECT ?? "";
    const silentSetting = hostEnvironment.MATTER_VOICE_SILENT ?? "";
    const testInject = environment.isPackaged || injectSetting === "" ? undefined : injectSetting;
    const testSilent = !environment.isPackaged && silentSetting === "1";
    // Dev screenshots of the blocked-mic state without changing the Mac's privacy settings.
    const testMicDenied =
      !environment.isPackaged && hostEnvironment.MATTER_VOICE_MIC_DENIED === "1";
    if (testSilent) {
      // Renderer sounds (Voice Mode's cues) stay off the speakers too.
      const mute = (window: Electron.BrowserWindow) => window.webContents.setAudioMuted(true);
      Electron.BrowserWindow.getAllWindows().forEach(mute);
      Electron.app.on("browser-window-created", (_event, window) => mute(window));
    }
    const bridge = createVoiceRuntimeBridge({
      helperPath,
      connect,
      ...(testInject ? { inject: testInject } : {}),
      silentOutput: testSilent,
      // The Island panel floats on top; only a focused main window shows the chat.
      toggleMode: () => {
        const focused = Electron.BrowserWindow.getFocusedWindow();
        return focused !== null && !focused.isAlwaysOnTop() ? "handsfree" : "ptt";
      },
      micAccess: () => {
        if (testMicDenied) return false;
        const status = Electron.systemPreferences.getMediaAccessStatus("microphone");
        if (status === "granted") return true;
        if (status !== "not-determined") return false;
        return Electron.systemPreferences.askForMediaAccess("microphone").catch(() => false);
      },
      // The hotkey's session shows in the notch Island (the renderer opens it and the Island draws
      // it), never by bringing the main window forward or switching Spaces.
      onEvent: broadcast,
      log: (message, data) => void runPromise(Effect.logInfo(message, data ?? {})),
    });

    const onCommand = (_event: Electron.IpcMainInvokeEvent, raw: unknown) => {
      if (typeof raw !== "object" || raw === null) return null;
      const command = raw as VoiceRuntimeCommand;
      switch (command.type) {
        case "start":
          bridge.start({
            mode: command.mode === "ptt" ? "ptt" : "handsfree",
            activeThreadId: command.activeThreadId ?? null,
          });
          return null;
        case "stop":
          bridge.stop();
          return null;
        case "cancel":
          bridge.cancel();
          return null;
        case "cancel-launch":
          bridge.cancelLaunch();
          return null;
        case "open-mic-settings":
          void Electron.shell.openExternal(MIC_PRIVACY_SETTINGS_URL);
          return null;
        case "ptt-end":
          bridge.pttEnd();
          return null;
        case "overlay-shown":
          if (typeof command.at === "number") bridge.overlayShown(command.at);
          return null;
        case "status":
          return { available: true, status: lastStatus };
      }
      return null;
    };
    Electron.ipcMain.handle(VOICE_RUNTIME_COMMAND_CHANNEL, onCommand);
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        Electron.ipcMain.removeHandler(VOICE_RUNTIME_COMMAND_CHANNEL);
        bridge.dispose();
      }),
    );
  }),
);
