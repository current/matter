import * as NodeEvents from "node:events";

import { assert, describe, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import { beforeEach, vi } from "vite-plus/test";

const {
  ipcHandlers,
  ipcListeners,
  appListeners,
  screenListeners,
  shellOpenExternal,
  createdPanels,
  webContentsById,
  windowByWebContents,
  mockBridge,
} = vi.hoisted(() => {
  const ipcHandlers = new Map<string, (event: unknown, raw: unknown) => unknown>();
  const ipcListeners = new Map<string, Set<(...args: unknown[]) => void>>();
  const appListeners = new Map<string, Set<(...args: unknown[]) => void>>();
  const screenListeners = new Map<string, Set<(...args: unknown[]) => void>>();
  const shellOpenExternal = vi.fn(() => Promise.resolve());
  const createdPanels: Array<{
    readonly destroy: ReturnType<typeof vi.fn>;
    readonly showInactive: ReturnType<typeof vi.fn>;
  }> = [];
  const webContentsById = new Map<number, unknown>();
  const windowByWebContents = new Map<unknown, unknown>();
  const mockBridge = {
    busy: false,
    ready: Promise.resolve(),
    start: vi.fn(),
    stop: vi.fn(),
    setMuted: vi.fn(),
    cancel: vi.fn(),
    cancelLaunch: vi.fn(),
    cancelWork: vi.fn(),
    pttEnd: vi.fn(),
    overlayShown: vi.fn(),
    configureHotkey: vi.fn(),
    dispose: vi.fn(),
  };
  return {
    ipcHandlers,
    ipcListeners,
    appListeners,
    screenListeners,
    shellOpenExternal,
    createdPanels,
    webContentsById,
    windowByWebContents,
    mockBridge,
  };
});

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- Electron runtime APIs are unavailable outside the Electron binary
vi.mock("electron", async () => {
  const NodeEvents = await import("node:events");
  class FakeBrowserWindow extends NodeEvents.EventEmitter {
    readonly webContents: NodeEvents.EventEmitter & {
      readonly id: number;
      readonly mainFrame: object;
      readonly isDestroyed: () => boolean;
      readonly send: ReturnType<typeof vi.fn>;
      readonly setWindowOpenHandler: ReturnType<typeof vi.fn>;
    };
    destroyed = false;
    visible = false;
    focused = false;
    readonly showInactive = vi.fn(() => {
      this.visible = true;
    });
    readonly hide = vi.fn(() => {
      this.visible = false;
    });
    readonly destroy = vi.fn(() => {
      this.destroyed = true;
      this.emit("closed");
    });
    readonly setBounds = vi.fn();
    readonly setAlwaysOnTop = vi.fn();
    readonly setVisibleOnAllWorkspaces = vi.fn();
    readonly setIgnoreMouseEvents = vi.fn();
    readonly loadURL = vi.fn(() => Promise.resolve());

    constructor() {
      super();
      const wc = Object.assign(new NodeEvents.EventEmitter(), {
        id: 900 + createdPanels.length,
        mainFrame: {},
        isDestroyed: () => this.destroyed,
        send: vi.fn(),
        setWindowOpenHandler: vi.fn(),
      });
      this.webContents = wc;
      createdPanels.push(this);
    }

    isDestroyed() {
      return this.destroyed;
    }
    isVisible() {
      return this.visible;
    }
    isFocused() {
      return this.focused;
    }
    isMinimized() {
      return false;
    }
  }

  return {
    BrowserWindow: Object.assign(FakeBrowserWindow, {
      getAllWindows: () => [],
      getFocusedWindow: () => null,
      fromWebContents: (wc: unknown) => windowByWebContents.get(wc) ?? null,
    }),
    webContents: {
      fromId: (id: number) => webContentsById.get(id) ?? null,
    },
    ipcMain: {
      handle: (channel: string, listener: (event: unknown, raw: unknown) => unknown) => {
        ipcHandlers.set(channel, listener);
      },
      removeHandler: (channel: string) => {
        ipcHandlers.delete(channel);
      },
      on: (channel: string, listener: (...args: unknown[]) => void) => {
        let set = ipcListeners.get(channel);
        if (!set) {
          set = new Set();
          ipcListeners.set(channel, set);
        }
        set.add(listener);
      },
      removeListener: (channel: string, listener: (...args: unknown[]) => void) => {
        ipcListeners.get(channel)?.delete(listener);
      },
    },
    app: {
      on: (event: string, listener: (...args: unknown[]) => void) => {
        let set = appListeners.get(event);
        if (!set) {
          set = new Set();
          appListeners.set(event, set);
        }
        set.add(listener);
      },
      removeListener: (event: string, listener: (...args: unknown[]) => void) => {
        appListeners.get(event)?.delete(listener);
      },
    },
    screen: {
      on: (event: string, listener: (...args: unknown[]) => void) => {
        let set = screenListeners.get(event);
        if (!set) {
          set = new Set();
          screenListeners.set(event, set);
        }
        set.add(listener);
      },
      removeListener: (event: string, listener: (...args: unknown[]) => void) => {
        screenListeners.get(event)?.delete(listener);
      },
      getCursorScreenPoint: () => ({ x: 100, y: 100 }),
      getDisplayNearestPoint: () => ({
        workArea: { x: 0, y: 0, width: 1440, height: 900 },
      }),
    },
    powerMonitor: {
      on() {
        return this;
      },
      removeListener() {
        return this;
      },
    },
    globalShortcut: {
      register: vi.fn(() => true),
      unregister: vi.fn(),
    },
    systemPreferences: {
      getMediaAccessStatus: vi.fn(() => "granted"),
      askForMediaAccess: vi.fn(() => Promise.resolve(true)),
    },
    shell: {
      openExternal: shellOpenExternal,
    },
  };
});

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- prevents spawning the native macOS voice helper binary during IPC sender tests
vi.mock("../../../../matter/voice-assistant/runtimeBridge.ts", () => ({
  createVoiceRuntimeBridge: () => mockBridge,
}));

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as DesktopBackendPool from "../backend/DesktopBackendPool.ts";
import * as DesktopLocalEnvironmentAuth from "../backend/DesktopLocalEnvironmentAuth.ts";
import { ElectronWindow } from "../electron/ElectronWindow.ts";
import { DesktopIsland } from "../island/DesktopIsland.ts";
import { DesktopSnapShot } from "../snapShot/DesktopSnapShot.ts";
import { MacPermissions } from "../permissions/MacPermissions.ts";
import * as DesktopVoiceOrbPanel from "./DesktopVoiceOrbPanel.ts";
import * as DesktopVoiceRuntime from "./DesktopVoiceRuntime.ts";

function makeFakeWindow(id: number) {
  const mainFrame = { frameId: id };
  const wc = Object.assign(new NodeEvents.EventEmitter(), {
    id,
    mainFrame,
    isDestroyed: () => false,
    send: vi.fn(),
  });
  const win = {
    webContents: wc,
    isDestroyed: () => false,
    isFocused: () => false,
    isVisible: () => true,
    isMinimized: () => false,
    restore: vi.fn(),
    show: vi.fn(),
    focus: vi.fn(),
  };
  webContentsById.set(id, wc);
  windowByWebContents.set(wc, win);
  return { win: win as unknown as Electron.BrowserWindow, wc, mainFrame };
}

beforeEach(() => {
  ipcHandlers.clear();
  ipcListeners.clear();
  appListeners.clear();
  screenListeners.clear();
  createdPanels.length = 0;
  webContentsById.clear();
  windowByWebContents.clear();
  shellOpenExternal.mockClear();
  mockBridge.start.mockClear();
  mockBridge.stop.mockClear();
  mockBridge.setMuted.mockClear();
  mockBridge.cancelWork.mockClear();
  mockBridge.dispose.mockClear();
});

describe("DesktopVoiceRuntime IPC sender trust", () => {
  it.effect("rejects non-global voice commands from non-main webContents and subframes", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const main = makeFakeWindow(1);
        const intruder = makeFakeWindow(2);

        const deps = Layer.mergeAll(
          Layer.succeed(DesktopEnvironment.DesktopEnvironment, {
            platform: "darwin",
            isPackaged: false,
            isDevelopment: true,
            rootDir: "/repo",
            resourcesPath: "/repo/resources",
            dirname: "/repo/dist",
            processArch: "arm64",
            path: { join: (...parts: string[]) => parts.join("/") },
          } as unknown as DesktopEnvironment.DesktopEnvironment["Service"]),
          Layer.succeed(FileSystem.FileSystem, {
            exists: () => Effect.succeed(true),
          } as unknown as FileSystem.FileSystem),
          Layer.succeed(DesktopLocalEnvironmentAuth.DesktopLocalEnvironmentAuth, {
            getBearerToken: Effect.succeed("secret-token"),
          } as unknown as DesktopLocalEnvironmentAuth.DesktopLocalEnvironmentAuth["Service"]),
          Layer.succeed(DesktopBackendPool.DesktopBackendPool, {
            list: Effect.succeed([]),
          } as unknown as DesktopBackendPool.DesktopBackendPool["Service"]),
          Layer.succeed(HostProcess.Environment, {}),
          Layer.succeed(HostProcess.KernelRelease, "27.0.0"),
          Layer.succeed(DesktopIsland, {
            globalVoice: Effect.succeed({
              settings: () => ({ enabled: true, shortcut: "off" }),
              attachGlobalVoice: () => {},
              openVoiceThread: () => {},
              setGlobalVoice: () => {},
            }),
          } as unknown as DesktopIsland["Service"]),
          Layer.succeed(SecureRandom.SecureRandom, {
            uuidV4: () => Effect.succeed("00000000-0000-4000-8000-000000000000"),
          } as unknown as SecureRandom.SecureRandom["Service"]),
          Layer.succeed(ElectronWindow, {
            main: Effect.succeedSome(main.win),
          } as unknown as ElectronWindow["Service"]),
          Layer.succeed(DesktopSnapShot, {
            state: Effect.succeed({ shortcutRegistered: false, shortcut: "off" }),
          } as unknown as DesktopSnapShot["Service"]),
          Layer.succeed(MacPermissions, {} as unknown as MacPermissions["Service"]),
        );

        yield* Layer.build(DesktopVoiceRuntime.layer.pipe(Layer.provide(deps)));
        const handler = ipcHandlers.get("desktop:voice-runtime-command");
        assert.isDefined(handler);

        const nonGlobalCommands = [
          {
            type: "start",
            captureId: 1,
            endpointPreset: "balanced",
            bargeIn: true,
            mode: "handsfree",
          },
          { type: "stop" },
          { type: "mute", muted: true },
          { type: "cancel-work", taskId: "task-1", captureId: 1 },
          { type: "open-mic-settings" },
          { type: "status" },
        ];

        for (const cmd of nonGlobalCommands) {
          const fromOtherWindow = yield* Effect.promise(() =>
            Promise.resolve(handler!({ sender: intruder.wc, senderFrame: intruder.mainFrame }, cmd))
              .then(() => "allowed")
              .catch(() => "rejected"),
          );
          assert.strictEqual(fromOtherWindow, "rejected", `other window: ${cmd.type}`);

          const fromSubframe = yield* Effect.promise(() =>
            Promise.resolve(handler!({ sender: main.wc, senderFrame: {} }, cmd))
              .then(() => "allowed")
              .catch(() => "rejected"),
          );
          assert.strictEqual(fromSubframe, "rejected", `subframe: ${cmd.type}`);
        }

        assert.lengthOf(mockBridge.start.mock.calls, 0);
        assert.lengthOf(shellOpenExternal.mock.calls, 0);

        // Trusted main window top frame succeeds.
        const status = yield* Effect.promise(() =>
          Promise.resolve(
            handler!({ sender: main.wc, senderFrame: main.mainFrame }, { type: "status" }),
          ),
        );
        assert.deepEqual(status, { available: true, status: null });

        yield* Effect.promise(() =>
          Promise.resolve(
            handler!(
              { sender: main.wc, senderFrame: main.mainFrame },
              {
                type: "start",
                captureId: 7,
                endpointPreset: "fast",
                bargeIn: false,
                mode: "ptt",
              },
            ),
          ),
        );
        assert.lengthOf(mockBridge.start.mock.calls, 1);
      }),
    ),
  );
});

describe("DesktopVoiceOrbPanel IPC sender trust", () => {
  it.effect(
    "refuses first-caller claim from non-main senders and binds strictly to main window",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const main = makeFakeWindow(10);
          const intruder = makeFakeWindow(20);

          const deps = Layer.mergeAll(
            Layer.succeed(DesktopEnvironment.DesktopEnvironment, {
              platform: "darwin",
              isDevelopment: true,
              dirname: "/repo/dist",
              path: { join: (...parts: string[]) => parts.join("/") },
            } as unknown as DesktopEnvironment.DesktopEnvironment["Service"]),
            Layer.succeed(ElectronWindow, {
              main: Effect.succeedSome(main.win),
            } as unknown as ElectronWindow["Service"]),
          );

          yield* Layer.build(DesktopVoiceOrbPanel.layer.pipe(Layer.provide(deps)));
          const syncHandler = ipcHandlers.get("desktop:voice-orb-panel-sync");
          assert.isDefined(syncHandler);

          // Intruder attempts to claim mainWebContentsId while latest === null.
          const intruderResult = yield* Effect.promise(() =>
            Promise.resolve(
              syncHandler!(
                { sender: intruder.wc, senderFrame: intruder.mainFrame },
                { epoch: 1, state: "listening" },
              ),
            )
              .then(() => "allowed")
              .catch(() => "rejected"),
          );
          assert.strictEqual(intruderResult, "rejected");
          assert.lengthOf(createdPanels, 0);

          // Subframe of main window is also rejected.
          const subframeResult = yield* Effect.promise(() =>
            Promise.resolve(
              syncHandler!({ sender: main.wc, senderFrame: {} }, { epoch: 1, state: "listening" }),
            )
              .then(() => "allowed")
              .catch(() => "rejected"),
          );
          assert.strictEqual(subframeResult, "rejected");
          assert.lengthOf(createdPanels, 0);

          // Trusted main window top frame succeeds and creates the panel.
          const mainResult = yield* Effect.promise(() =>
            Promise.resolve(
              syncHandler!(
                { sender: main.wc, senderFrame: main.mainFrame },
                { epoch: 1, state: "listening" },
              ),
            )
              .then(() => "allowed")
              .catch(() => "rejected"),
          );
          assert.strictEqual(mainResult, "allowed");
          assert.lengthOf(createdPanels, 1);
        }),
      ),
  );
});
