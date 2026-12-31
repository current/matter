// oxlint-disable effecttsgo/global-fetch -- The bridge's connect callback runs outside Effect, from the helper's hotkey.
import { PRIMARY_LOCAL_ENVIRONMENT_ID } from "@t3tools/contracts/ipc";
import { MatterGlobalVoiceCommand } from "@t3tools/contracts/matterGlobalVoice";
import { isModifierPairShortcut } from "@t3tools/contracts/settings";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Electron from "electron";

import {
  createVoiceRuntimeBridge,
  type VoiceBridgeEvent,
} from "../../../../matter/voice-assistant/runtimeBridge.ts";
import type { VoiceCaptureConflict } from "../../../../matter/voice-assistant/runtimeProtocol.ts";
import { DesktopIpcUntrustedSenderError } from "../ipc/DesktopIpc.ts";
import { MacPermissions } from "../permissions/MacPermissions.ts";
import { DesktopSnapShot } from "../snapShot/DesktopSnapShot.ts";
import { toElectronAccelerator } from "../snapShot/snapShot.ts";
import { createDesktopGlobalVoice } from "./DesktopGlobalVoice.ts";
import { DesktopIsland } from "../island/DesktopIsland.ts";
import { ElectronWindow } from "../electron/ElectronWindow.ts";
import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as DesktopBackendPool from "../backend/DesktopBackendPool.ts";
import * as DesktopLocalEnvironmentAuth from "../backend/DesktopLocalEnvironmentAuth.ts";

/** Main → renderer: `VoiceBridgeEvent`s for the Voice Mode bar and its latency readout. */
const VOICE_RUNTIME_EVENT_CHANNEL = "desktop:voice-runtime-event";
/** Renderer → main: start, stop, cancel, cancel-launch, ptt-end, open-mic-settings, overlay-shown. */
const VOICE_RUNTIME_COMMAND_CHANNEL = "desktop:voice-runtime-command";

export const VoiceRuntimeCommandSchema = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("start"),
    captureId: Schema.optional(Schema.Finite),
    endpointPreset: Schema.Literals(["fast", "balanced", "patient"]),
    bargeIn: Schema.Boolean,
    mode: Schema.Literals(["handsfree", "ptt"]),
    activeThreadId: Schema.optional(Schema.NullOr(Schema.String)),
  }),
  Schema.Struct({ type: Schema.Literal("mute"), muted: Schema.Boolean }),
  Schema.Struct({ type: Schema.Literal("browser-acquire"), captureId: Schema.Finite }),
  Schema.Struct({ type: Schema.Literal("browser-release"), captureId: Schema.Finite }),
  Schema.Struct({ type: Schema.Literal("stop") }),
  Schema.Struct({
    type: Schema.Literal("cancel-work"),
    taskId: Schema.String,
    captureId: Schema.Finite,
  }),
  Schema.Struct({ type: Schema.Literal("cancel") }),
  Schema.Struct({ type: Schema.Literal("cancel-launch") }),
  Schema.Struct({ type: Schema.Literal("ptt-end") }),
  Schema.Struct({ type: Schema.Literal("open-mic-settings") }),
  Schema.Struct({ type: Schema.Literal("overlay-shown"), at: Schema.Finite }),
  Schema.Struct({ type: Schema.Literal("status") }),
]);

function isTrustedMainWindowSender(
  main: Electron.BrowserWindow | null,
  event: Pick<Electron.IpcMainInvokeEvent, "sender" | "senderFrame">,
): boolean {
  return (
    main !== null &&
    !main.isDestroyed() &&
    main.webContents === event.sender &&
    main.webContents.id === event.sender.id &&
    event.senderFrame === main.webContents.mainFrame
  );
}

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
    const windows = yield* ElectronWindow;
    const permissions = yield* MacPermissions;
    const runPromise = Effect.runPromiseWith(yield* Effect.context<never>());
    const openMicrophoneSettings = () =>
      void runPromise(
        permissions.openSettings("microphone", {
          owner: Electron.BrowserWindow.getFocusedWindow(),
        }),
      );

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
    // The helper needs macOS 15 (Darwin 24) and Matter runs from macOS 13: there it would never start.
    const tooOld = Number.parseInt(yield* HostProcess.KernelRelease, 10) < 24;
    if (tooOld || !(yield* fileSystem.exists(helperPath).pipe(Effect.orElseSucceed(() => false)))) {
      yield* Effect.logInfo(
        "Voice Mode helper can't run; the renderer keeps the browser pipeline.",
        {
          helperPath,
          tooOld,
        },
      );
      Electron.ipcMain.handle(VOICE_RUNTIME_COMMAND_CHANNEL, async (event) => {
        const main = Option.getOrNull(await runPromise(windows.main));
        if (!isTrustedMainWindowSender(main, event)) {
          throw new DesktopIpcUntrustedSenderError({ channel: VOICE_RUNTIME_COMMAND_CHANNEL });
        }
        return {
          available: false,
          ok: false,
          error: tooOld
            ? "Global Voice Mode needs macOS 15 or later."
            : "Global Voice Mode isn't part of this build of Matter.",
          status: null,
        };
      });
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => Electron.ipcMain.removeHandler(VOICE_RUNTIME_COMMAND_CHANNEL)),
      );
      return;
    }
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
      const requestTicket = (bearer: string) =>
        fetch(new URL("/api/auth/websocket-ticket/media", base), {
          method: "POST",
          headers: { authorization: `Bearer ${bearer}` },
        });
      let response = await requestTicket(token);
      if (response.status === 401) {
        // The server no longer takes the kept sign-in; a fresh one gets one more try.
        await runPromise(auth.forgetBearerToken(token));
        response = await requestTicket(await runPromise(auth.getBearerToken));
      }
      if (!response.ok) throw new Error(`ticket request failed (${response.status})`);
      const { ticket } = (await response.json()) as { ticket: string };
      const url = new URL("/api/mattr/voice-assistant/runtime", base);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      url.searchParams.set("wsTicket", ticket);
      return url.href;
    };

    let lastStatus: VoiceBridgeEvent | null = null;
    let captureId: number | undefined;
    let captureOwner: Electron.WebContents | null = null;
    const broadcast = (event: VoiceBridgeEvent) => {
      if (event.type === "status") lastStatus = event;
      if (captureOwner && !captureOwner.isDestroyed())
        captureOwner.send(
          VOICE_RUNTIME_EVENT_CHANNEL,
          captureId === undefined ? event : { ...event, captureId },
        );
      if (event.type === "status" && event.status === "idle") release();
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
    const island = yield* (yield* DesktopIsland).globalVoice;
    const random = yield* SecureRandom.SecureRandom;
    const sessionPrefix = yield* random.uuidV4().pipe(Effect.orDie);
    let sequence = 0;
    const snapShot = yield* DesktopSnapShot;
    const micAccess = () => {
      if (testMicDenied) return false;
      const status = Electron.systemPreferences.getMediaAccessStatus("microphone");
      if (status === "granted") return true;
      if (status !== "not-determined") return false;
      return Electron.systemPreferences.askForMediaAccess("microphone").catch(() => false);
    };
    let owner: Electron.WebContents | null = null;
    const bridge = createVoiceRuntimeBridge({
      helperPath,
      connect,
      ...(testInject ? { inject: testInject } : {}),
      silentOutput: testSilent,
      hotkey: "off",
      micAccess,
      onGesture: (kind) => globalVoice.gesture(kind),
      onGlobalEvent: (sessionId, event) => globalVoice.onEvent(sessionId, event),
      onEvent: broadcast,
      log: (message, data) => void runPromise(Effect.logInfo(message, data ?? {})),
    });

    function release() {
      captureOwner?.removeListener("destroyed", lost);
      captureOwner?.removeListener("render-process-gone", lost);
      captureOwner?.removeListener("did-navigate", lost);
      captureOwner = null;
    }
    function lost() {
      release();
      bridge.stop();
    }
    const globalVoice = createDesktopGlobalVoice({
      captureBusy: () => captureOwner !== null,
      bridge,
      nextId: () => sessionPrefix + "-" + ++sequence,
      registry: Electron.globalShortcut,
      present: island.setGlobalVoice,
      island: island.settings,
      open: island.openVoiceThread,
      settings: openMicrophoneSettings,
      host: (event) => {
        if (owner && !owner.isDestroyed()) owner.send(VOICE_RUNTIME_EVENT_CHANNEL, event);
      },
    });
    island.attachGlobalVoice(globalVoice);
    let dictating = false;
    const detach = () => {
      dictating = false;
      owner?.removeListener("destroyed", detach);
      owner?.removeListener("render-process-gone", detach);
      owner?.removeListener("did-start-navigation", navigation);
      owner = null;
      globalVoice.dispose();
    };
    function navigation(_event: Electron.Event, _url: string, inPlace: boolean, main: boolean) {
      if (main && !inPlace) detach();
    }
    const suspended = new Set<string>();
    const suspend = (reason: string) => {
      suspended.add(reason);
      globalVoice.suspend();
      // A chat's session too: nobody can see or end an open microphone on a locked or sleeping Mac.
      bridge.stop();
    };
    const resume = (reason: string) => {
      suspended.delete(reason);
      if (!suspended.size) globalVoice.resume();
    };
    const sleep = () => suspend("sleep");
    const wake = () => resume("sleep");
    const lock = () => suspend("lock");
    const unlock = () => resume("lock");
    Electron.powerMonitor
      .on("suspend", sleep)
      .on("resume", wake)
      .on("lock-screen", lock)
      .on("unlock-screen", unlock);
    const decodeGlobal = Schema.decodeUnknownOption(MatterGlobalVoiceCommand);
    const decodeRuntime = Schema.decodeUnknownOption(VoiceRuntimeCommandSchema);
    const onCommand = async (event: Electron.IpcMainInvokeEvent, raw: unknown) => {
      const isGlobalCommand =
        typeof raw === "object" &&
        raw !== null &&
        "type" in raw &&
        typeof raw.type === "string" &&
        raw.type.startsWith("global-");
      const main = Option.getOrNull(await runPromise(windows.main));
      if (!isTrustedMainWindowSender(main, event)) {
        if (isGlobalCommand) return { ok: false, error: "Invalid Global Voice Mode request." };
        throw new DesktopIpcUntrustedSenderError({ channel: VOICE_RUNTIME_COMMAND_CHANNEL });
      }
      if (typeof raw !== "object" || raw === null) return null;
      if (isGlobalCommand) {
        const decoded = decodeGlobal(raw);
        if (Option.isNone(decoded))
          return { ok: false, error: "Invalid Global Voice Mode request." };
        const capture = await runPromise(snapShot.state);
        const command = decoded.value;
        if (command.type === "global-request-permission") return micAccess();
        if (command.type === "global-configure") {
          if (owner !== event.sender) {
            detach();
            owner = event.sender;
            owner.once("destroyed", detach);
            owner.once("render-process-gone", detach);
            owner.on("did-start-navigation", navigation);
          }
          if (capture.shortcutRegistered && !isModifierPairShortcut(capture.shortcut)) {
            return globalVoice.configure({
              ...command,
              reserved: [...(command.reserved ?? []), toElectronAccelerator(capture.shortcut)],
            });
          }
          return globalVoice.configure(command);
        }
        if (event.sender !== owner) return false;
        if (command.type === "global-microphone") {
          dictating = command.dictating === true;
          globalVoice.microphone(command.busy);
          return true;
        }
        return globalVoice.result(command);
      }
      const decoded = decodeRuntime(raw);
      if (Option.isNone(decoded)) return null;
      const command = decoded.value;
      if (globalVoice.active && command.type !== "status" && command.type !== "open-mic-settings") {
        return { reason: "global-voice" } satisfies VoiceCaptureConflict;
      }
      if (
        command.type !== "status" &&
        command.type !== "open-mic-settings" &&
        captureOwner &&
        captureOwner !== event.sender
      )
        return { reason: "other-window" } satisfies VoiceCaptureConflict;
      switch (command.type) {
        case "mute":
          if (captureOwner === event.sender) bridge.setMuted(command.muted);
          return null;
        case "browser-release":
          if (!bridge.busy && captureOwner === event.sender && command.captureId === captureId)
            release();
          return null;
        case "browser-acquire":
        case "start":
          if (bridge.busy || captureOwner)
            return { reason: "other-window" } satisfies VoiceCaptureConflict;
          if (dictating) return { reason: "dictation" } satisfies VoiceCaptureConflict;
          captureId = command.captureId;
          captureOwner = event.sender;
          captureOwner.once("destroyed", lost);
          captureOwner.once("render-process-gone", lost);
          captureOwner.once("did-navigate", lost);
          if (command.type === "browser-acquire") return true;
          bridge.start({
            bargeIn: command.bargeIn,
            endpointPreset: command.endpointPreset,
            mode: command.mode === "ptt" ? "ptt" : "handsfree",
            activeThreadId: command.activeThreadId ?? null,
          });
          return null;
        case "stop":
          bridge.stop();
          return null;
        case "cancel-work":
          if (
            captureOwner === event.sender &&
            captureId === command.captureId &&
            typeof command.taskId === "string" &&
            command.taskId
          )
            bridge.cancelWork(command.taskId);
          return null;
        case "cancel":
          bridge.cancel();
          return null;
        case "cancel-launch":
          bridge.cancelLaunch();
          return null;
        case "open-mic-settings":
          openMicrophoneSettings();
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
    void bridge.ready.then(async () => {
      const main = Option.getOrNull(await runPromise(windows.main));
      if (main && !main.isDestroyed()) {
        main.webContents.send(VOICE_RUNTIME_EVENT_CHANNEL, { type: "helper-ready" });
      }
    });
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        Electron.ipcMain.removeHandler(VOICE_RUNTIME_COMMAND_CHANNEL);
        Electron.powerMonitor
          .removeListener("suspend", sleep)
          .removeListener("resume", wake)
          .removeListener("lock-screen", lock)
          .removeListener("unlock-screen", unlock);
        detach();
        island.attachGlobalVoice(null);
        release();
        bridge.dispose();
      }),
    );
  }),
);
