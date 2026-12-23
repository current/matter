import type * as NodeEvents from "node:events";

import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { beforeEach, vi } from "vite-plus/test";

import {
  ISLAND_EXPAND_REQUEST_CHANNEL,
  ISLAND_SNAPSHOT_CHANNEL,
  type IslandSettings,
  type IslandSnapshot,
} from "../../../../matter/island/types.ts";

const { createdWindows, ipcListeners, screenListeners, mainSent } = vi.hoisted(() => ({
  createdWindows: [] as Array<{
    readonly webContents: NodeEvents.EventEmitter & {
      readonly id: number;
      readonly isDestroyed: () => boolean;
      readonly send: ReturnType<typeof vi.fn>;
      readonly setWindowOpenHandler: ReturnType<typeof vi.fn>;
    };
    destroyed: boolean;
    visible: boolean;
    focused: boolean;
    focusable: boolean;
    readonly destroy: ReturnType<typeof vi.fn>;
    readonly hide: ReturnType<typeof vi.fn>;
    readonly showInactive: ReturnType<typeof vi.fn>;
    readonly setBounds: ReturnType<typeof vi.fn>;
    readonly setIgnoreMouseEvents: ReturnType<typeof vi.fn>;
    readonly loadURL: ReturnType<typeof vi.fn>;
    emit: (event: string, ...args: unknown[]) => boolean;
  }>,
  ipcListeners: new Map<string, Set<(...args: unknown[]) => void>>(),
  screenListeners: new Map<string, Set<(...args: unknown[]) => void>>(),
  mainSent: [] as Array<readonly [string, unknown]>,
}));

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- Electron runtime APIs are unavailable outside the Electron binary
vi.mock("electron", async () => {
  const NodeEvents = await import("node:events");
  const fakeMainWindow = {
    isDestroyed: () => false,
    isMinimized: () => false,
    show: vi.fn(),
    focus: vi.fn(),
    restore: vi.fn(),
    webContents: {
      id: 1,
      isDestroyed: () => false,
      send: (channel: string, payload: unknown) => {
        mainSent.push([channel, payload]);
      },
    },
  };

  class FakeBrowserWindow extends NodeEvents.EventEmitter {
    readonly webContents: NodeEvents.EventEmitter & {
      readonly id: number;
      readonly isDestroyed: () => boolean;
      readonly send: ReturnType<typeof vi.fn>;
      readonly setWindowOpenHandler: ReturnType<typeof vi.fn>;
    };
    destroyed = false;
    visible = false;
    focused = false;
    focusable = true;
    readonly destroy = vi.fn(() => {
      if (this.destroyed) return;
      this.destroyed = true;
      this.emit("closed");
    });
    readonly hide = vi.fn(() => {
      this.visible = false;
      this.focused = false;
    });
    readonly showInactive = vi.fn(() => {
      this.visible = true;
    });
    readonly setBounds = vi.fn();
    readonly setAlwaysOnTop = vi.fn();
    readonly setVisibleOnAllWorkspaces = vi.fn();
    readonly setIgnoreMouseEvents = vi.fn();
    readonly setFocusable = vi.fn((next: boolean) => {
      this.focusable = next;
    });
    readonly loadURL = vi.fn(() => Promise.resolve());

    constructor() {
      super();
      this.webContents = Object.assign(new NodeEvents.EventEmitter(), {
        id: 100 + createdWindows.length,
        isDestroyed: () => this.destroyed,
        send: vi.fn(),
        setWindowOpenHandler: vi.fn(),
      });
      createdWindows.push(this);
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
    isFocusable() {
      return this.focusable;
    }
    getBounds() {
      return { x: 0, y: 0, width: 520, height: 420 };
    }
  }

  return {
    BrowserWindow: Object.assign(FakeBrowserWindow, {
      getAllWindows: () => [fakeMainWindow],
      getFocusedWindow: () => null,
      fromWebContents: (wc: { readonly id: number }) => (wc.id === 1 ? fakeMainWindow : null),
    }),
    webContents: {
      fromId: (id: number) => (id === 1 ? fakeMainWindow.webContents : null),
    },
    ipcMain: {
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
      getPrimaryDisplay: () => ({
        bounds: { x: 0, y: 0, width: 1512, height: 982 },
        workArea: { x: 0, y: 37, width: 1512, height: 878 },
      }),
      getDisplayNearestPoint: () => ({
        bounds: { x: 0, y: 0, width: 1512, height: 982 },
        workArea: { x: 0, y: 37, width: 1512, height: 878 },
      }),
    },
    powerMonitor: new NodeEvents.EventEmitter(),
    globalShortcut: {
      register: vi.fn(() => true),
      unregister: vi.fn(),
    },
    shell: {
      openExternal: vi.fn(() => Promise.resolve()),
    },
    Menu: {
      buildFromTemplate: vi.fn(() => ({ popup: vi.fn() })),
    },
  };
});

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- skips macOS AppKit native FFI during Linux/unit window lifecycle tests
vi.mock("./IslandMacPanel.ts", () => ({
  focusIslandWithoutActivating: vi.fn(() => Promise.resolve()),
}));

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as DesktopIpc from "../ipc/DesktopIpc.ts";
import { MacPermissions } from "../permissions/MacPermissions.ts";
import * as DesktopIsland from "./DesktopIsland.ts";
import { installDesktopIslandIpc } from "./DesktopIslandIpc.ts";
import { makeIslandSnapshot } from "./islandTestFixtures.ts";

beforeEach(() => {
  createdWindows.length = 0;
  ipcListeners.clear();
  screenListeners.clear();
  mainSent.length = 0;
});

describe("DesktopIslandIpc payload validation", () => {
  it.effect("rejects malformed snapshot, settings, and openPanel payloads cleanly", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const invoke = new Map<string, DesktopIpc.DesktopIpcHandleListener>();
        const receivedSnapshots: IslandSnapshot[] = [];
        const receivedSettings: IslandSettings[] = [];
        const openCalls: Array<{ readonly startVoice?: boolean } | undefined> = [];

        const ipcLayer = DesktopIpc.layerTest({
          removeHandler: (channel) => void invoke.delete(channel),
          handle: (channel, listener) => void invoke.set(channel, listener),
          removeAllListeners: () => {},
          on: () => {},
        });
        const islandLayer = Layer.succeed(
          DesktopIsland.DesktopIsland,
          DesktopIsland.DesktopIsland.of({
            globalVoice: Effect.succeed({
              settings: () => makeIslandSnapshot().settings,
              attachGlobalVoice: () => {},
              openVoiceThread: () => {},
              setGlobalVoice: () => {},
            }),
            syncSnapshot: (snapshot) =>
              Effect.sync(() => {
                receivedSnapshots.push(snapshot);
              }),
            updateSettings: (settings) =>
              Effect.sync(() => {
                receivedSettings.push(settings);
              }),
            openPanel: (options) =>
              Effect.sync(() => {
                openCalls.push(options);
              }),
            closePanel: () => Effect.void,
          }),
        );

        yield* installDesktopIslandIpc().pipe(Effect.provide(Layer.merge(ipcLayer, islandLayer)));

        const sender = { sender: { id: 1 }, senderFrame: {} };
        const syncHandler = invoke.get("desktop:island-sync-snapshot")!;
        const settingsHandler = invoke.get("desktop:island-update-settings")!;
        const openHandler = invoke.get("desktop:island-open-panel")!;

        const malformedSnapshots: unknown[] = [
          null,
          undefined,
          "bad",
          {},
          { ...makeIslandSnapshot(), settings: null },
          { ...makeIslandSnapshot(), voiceSession: {} },
          { ...makeIslandSnapshot(), voiceSession: { view: null, label: "x", labels: {} } },
        ];
        for (const bad of malformedSnapshots) {
          const outcome = yield* Effect.promise(() =>
            Promise.resolve(syncHandler(sender, bad))
              .then(() => "ok")
              .catch(() => "rejected"),
          );
          assert.strictEqual(outcome, "rejected");
        }

        const malformedSettings: unknown[] = [null, {}, { enabled: "yes" }];
        for (const bad of malformedSettings) {
          const outcome = yield* Effect.promise(() =>
            Promise.resolve(settingsHandler(sender, bad))
              .then(() => "ok")
              .catch(() => "rejected"),
          );
          assert.strictEqual(outcome, "rejected");
        }

        const badOpen = yield* Effect.promise(() =>
          Promise.resolve(openHandler(sender, { startVoice: "nope" }))
            .then(() => "ok")
            .catch(() => "rejected"),
        );
        assert.strictEqual(badOpen, "rejected");
        assert.lengthOf(receivedSnapshots, 0);
        assert.lengthOf(receivedSettings, 0);
        assert.lengthOf(openCalls, 0);

        // Valid snapshot passes through and strips transient global voiceSession.
        const valid = makeIslandSnapshot({
          voiceSession: {
            view: { origin: "global" } as never,
            label: "Listening",
            labels: {} as never,
          },
        });
        yield* Effect.promise(() => Promise.resolve(syncHandler(sender, valid)));
        assert.lengthOf(receivedSnapshots, 1);
        assert.isNull(receivedSnapshots[0]!.voiceSession);

        yield* Effect.promise(() => Promise.resolve(openHandler(sender, undefined)));
        assert.lengthOf(openCalls, 1);
      }),
    ),
  );
});

describe("DesktopIsland crash recovery and did-finish-load cancellation", () => {
  const environmentLayer = Layer.succeed(DesktopEnvironment.DesktopEnvironment, {
    platform: "darwin",
    isDevelopment: true,
    dirname: "/repo/dist",
    path: { join: (...parts: string[]) => parts.join("/") },
  } as unknown as DesktopEnvironment.DesktopEnvironment["Service"]);
  const desktopEnvLayer = Layer.merge(
    environmentLayer,
    Layer.succeed(MacPermissions, {} as unknown as MacPermissions["Service"]),
  );

  it.effect(
    "recovers cleanly after render-process-gone by tearing down and recreating the window",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const island = yield* DesktopIsland.DesktopIsland.pipe(
            Effect.provide(DesktopIsland.layer.pipe(Layer.provide(desktopEnvLayer))),
          );
          const snapshot = makeIslandSnapshot({
            settings: { ...makeIslandSnapshot().settings, enabled: true, shortcut: "off" },
          });
          yield* island.syncSnapshot(snapshot, 1);
          assert.lengthOf(createdWindows, 1);

          const firstWin = createdWindows[0]!;
          firstWin.webContents.emit("did-finish-load");
          assert.isTrue(
            firstWin.webContents.send.mock.calls.some(([ch]) => ch === ISLAND_SNAPSHOT_CHANNEL),
          );

          // Simulate renderer crash.
          firstWin.webContents.emit("render-process-gone");
          assert.lengthOf(firstWin.destroy.mock.calls, 1);
          assert.isTrue(firstWin.destroyed);

          // Next sync recreates a fresh BrowserWindow cleanly instead of talking to the dead one.
          yield* island.syncSnapshot(snapshot, 1);
          assert.lengthOf(createdWindows, 2);
          const secondWin = createdWindows[1]!;
          secondWin.webContents.emit("did-finish-load");
          assert.isTrue(
            secondWin.webContents.send.mock.calls.some(([ch]) => ch === ISLAND_SNAPSHOT_CHANNEL),
          );
        }),
      ),
  );

  it.effect(
    "cancels pending did-finish-load open dispatch when closed or disabled before load",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const island = yield* DesktopIsland.DesktopIsland.pipe(
            Effect.provide(DesktopIsland.layer.pipe(Layer.provide(desktopEnvLayer))),
          );
          const settings = {
            ...makeIslandSnapshot().settings,
            enabled: true,
            shortcut: "off" as const,
          };
          yield* island.updateSettings(settings);

          // Open before did-finish-load, then close before load completes.
          yield* island.openPanel();
          assert.lengthOf(createdWindows, 1);
          const win = createdWindows[0]!;
          yield* island.closePanel();

          // Now finish loading: must NOT dispatch an open command.
          win.webContents.emit("did-finish-load");
          assert.isFalse(
            win.webContents.send.mock.calls.some(
              ([ch, payload]) =>
                ch === ISLAND_EXPAND_REQUEST_CHANNEL &&
                typeof payload === "object" &&
                payload !== null &&
                "type" in payload &&
                payload.type === "open",
            ),
          );

          // Also test disabling while an open is pending on a freshly created window.
          win.webContents.emit("render-process-gone");
          yield* island.openPanel();
          assert.lengthOf(createdWindows, 2);
          const win2 = createdWindows[1]!;
          yield* island.updateSettings({ ...settings, enabled: false });
          win2.webContents.emit("did-finish-load");
          assert.isFalse(
            win2.webContents.send.mock.calls.some(
              ([ch, payload]) =>
                ch === ISLAND_EXPAND_REQUEST_CHANNEL &&
                typeof payload === "object" &&
                payload !== null &&
                "type" in payload &&
                payload.type === "open",
            ),
          );
        }),
      ),
  );

  it.effect("is a no-op on non-macOS platforms without creating windows or IPC listeners", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const linuxEnvLayer = Layer.mergeAll(
          Layer.succeed(DesktopEnvironment.DesktopEnvironment, {
            platform: "linux",
            isDevelopment: true,
            dirname: "/repo/dist",
            path: { join: (...parts: string[]) => parts.join("/") },
          } as unknown as DesktopEnvironment.DesktopEnvironment["Service"]),
          Layer.succeed(MacPermissions, {} as unknown as MacPermissions["Service"]),
        );
        const island = yield* DesktopIsland.DesktopIsland.pipe(
          Effect.provide(DesktopIsland.layer.pipe(Layer.provide(linuxEnvLayer))),
        );
        yield* island.syncSnapshot(makeIslandSnapshot(), 1);
        yield* island.openPanel();
        assert.lengthOf(createdWindows, 0);
        assert.strictEqual(ipcListeners.size, 0);
      }),
    ),
  );
});
