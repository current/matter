import * as NodeEvents from "node:events";
import {
  MATTER_GLOBAL_VOICE_FIXTURES as fixtures,
  DEFAULT_MATTER_GLOBAL_VOICE_SETTINGS,
  decodeMatterGlobalVoiceFrame,
  MatterGlobalVoiceActionRequest,
  MatterGlobalVoiceActionResult,
  MatterGlobalVoiceSettings,
  MatterGlobalVoiceStart,
  MatterGlobalVoicePresentation,
  type MatterGlobalVoiceHostEvent,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { expect, it, vi } from "vite-plus/test";
import { DEFAULT_ISLAND_SETTINGS } from "../../../../matter/island/types.ts";
import { createVoiceRuntimeBridge } from "../../../../matter/voice-assistant/runtimeBridge.ts";
import {
  encodeVoiceFrame,
  encodeVoiceJsonFrame,
  VOICE_FRAME_MIC,
} from "../../../../matter/voice-assistant/runtimeProtocol.ts";
import { createDesktopGlobalVoice, createVoiceRegistration } from "./DesktopGlobalVoice.ts";

const isSettings = Schema.is(MatterGlobalVoiceSettings);
const isActionResult = Schema.is(MatterGlobalVoiceActionResult);

it("round trips the shared wire examples and rejects unsupported settings and invented delivery states", () => {
  const frames = [
    [MatterGlobalVoiceSettings, fixtures.settings],
    [MatterGlobalVoiceStart, fixtures.start],
    [MatterGlobalVoiceActionRequest, fixtures.request],
    [MatterGlobalVoiceActionResult, fixtures.result],
    [MatterGlobalVoicePresentation, fixtures.presentation],
  ] as const;
  for (const [schema, example] of frames) {
    expect(Schema.decodeUnknownSync(schema)(JSON.parse(JSON.stringify(example)))).toEqual(example);
  }
  expect(() =>
    decodeMatterGlobalVoiceFrame({ ...fixtures.request, operation: "open_app" }),
  ).toThrow();
  expect(isSettings({ ...fixtures.settings, version: 2 })).toBe(false);
  expect(
    isActionResult({
      ...fixtures.result,
      receipt: { ...fixtures.result.receipt, delivery: "read" },
    }),
  ).toBe(false);
});

it("keeps the working shortcut on registration failure and rejects equivalent reservations", () => {
  const log: string[] = [];
  const bind = createVoiceRegistration(
    {
      register: (key) => {
        log.push("+" + key);
        return key !== "Ctrl+P";
      },
      unregister: (key) => log.push("-" + key),
    },
    (on) => log.push(String(on)),
    () => {},
  );
  const custom = (accelerator: string) => ({ kind: "custom", accelerator }) as const;
  const island = DEFAULT_ISLAND_SETTINGS;
  expect(bind("right-option", { ...island, shortcut: "option" }).ok).toBe(false);
  expect(bind("right-option", island).ok).toBe(true);
  for (const key of ["Shift+CommandOrControl+D", "⌘⇧Space", "Escape", "Alt+Ctrl+S"])
    expect(bind(custom(key), island, ["Control+Option+S"]).ok).toBe(false);
  expect(bind(custom("Ctrl+Shift+Space"), island).ok).toBe(true);
  expect(bind(custom("Ctrl+P"), island).ok).toBe(false);
  expect(bind(custom("Shift+Control+Space"), island).ok).toBe(true);
  bind("off", island);
  expect(log).toEqual(["true", "+Ctrl+Shift+Space", "false", "+Ctrl+P", "-Ctrl+Shift+Space"]);
});

class Socket extends EventTarget {
  readonly sent: unknown[] = [];
  send(data: unknown) {
    this.sent.push(typeof data === "string" ? JSON.parse(data) : data);
  }
  close() {}
  receive(message: unknown) {
    this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(message) }));
  }
}
function setup() {
  const sockets: Socket[] = [];
  const stdout = new NodeEvents.EventEmitter();
  const helper = Object.assign(new NodeEvents.EventEmitter(), {
    stdout,
    stderr: new NodeEvents.EventEmitter(),
    stdin: Object.assign(new NodeEvents.EventEmitter(), { writable: true, write() {} }),
    kill() {},
  });
  vi.stubGlobal(
    "WebSocket",
    class extends Socket {
      constructor() {
        super();
        sockets.push(this);
      }
    },
  );
  const open = vi.fn();
  const host: MatterGlobalVoiceHostEvent[] = [];
  const views: (MatterGlobalVoicePresentation | null)[] = [];
  const legacy = vi.fn();
  const bridge = createVoiceRuntimeBridge({
    helperPath: "test",
    launchHelper: () => helper,
    connect: () => Promise.resolve("ws://localhost"),
    onEvent: legacy,
    hotkey: "off",
    onGesture: (kind) => controller.gesture(kind),
    onGlobalEvent: (id, event) => controller.onEvent(id, event),
  });
  let sequence = 0;
  const controller = createDesktopGlobalVoice({
    nextId: () => "voice-" + ++sequence,
    bridge,
    host: (event) => host.push(event),
    present: (v) => views.push(v),
    registry: { register: () => true, unregister: () => {} },
    island: () => DEFAULT_ISLAND_SETTINGS,
    settings: () => {},
    open,
  });
  const hotkey = (kind: "toggle" | "ptt-down" | "ptt-up" | "ptt-cancel") =>
    stdout.emit("data", encodeVoiceJsonFrame({ type: "hotkey", kind, at: 1 }));
  const mic = () => {
    const payload = new Uint8Array(648);
    new DataView(payload.buffer).setFloat64(0, Number.MAX_SAFE_INTEGER, true);
    stdout.emit("data", encodeVoiceFrame(VOICE_FRAME_MIC, payload));
  };
  const configure = () =>
    controller.configure({
      type: "global-configure",
      settings: DEFAULT_MATTER_GLOBAL_VOICE_SETTINGS,
    });
  return {
    sockets,
    bridge,
    controller,
    hotkey,
    mic,
    host,
    views,
    legacy,
    configure,
    open,
    escape: (sessionId: string) =>
      stdout.emit("data", encodeVoiceJsonFrame({ type: "escape", sessionId })),
    [Symbol.dispose]() {
      controller.dispose();
      bridge.dispose();
      vi.unstubAllGlobals();
    },
  };
}
it("gates PTT audio on capability acknowledgment, preserves early release and preroll, cancels chords and toggles hands-free", async () => {
  using h = setup();
  h.hotkey("toggle");
  expect(h.host).toEqual([]);
  h.configure();
  h.hotkey("ptt-down");
  expect(h.host[0]).toMatchObject({
    type: "starting",
    origin: "global",
    activeThreadId: null,
    inputMode: "ptt",
  });
  const sessionId = h.views.at(-1)!.sessionId;
  h.mic();
  h.hotkey("ptt-up");
  await Promise.resolve();
  const socket = h.sockets[0]!;
  socket.dispatchEvent(new Event("open"));
  expect(socket.sent).toHaveLength(1);
  socket.receive({ type: "ready", capabilities: { globalVoiceVersion: 1, sessionId } });
  expect(socket.sent[2]).toMatchObject({ type: "ptt-end" });
  for (let i = 0; i < 19; i++) h.mic();
  expect(socket.sent).toHaveLength(3);
  h.hotkey("ptt-down");
  expect(socket.sent).toHaveLength(18);
  h.hotkey("ptt-cancel");
  expect(socket.sent.at(-1)).toEqual({ type: "cancel" });
  expect(h.views.at(-1)?.held).toBe(false);
  h.hotkey("toggle");
  expect(h.bridge.busy).toBe(false);
  h.hotkey("toggle");
  expect(h.views.at(-1)?.inputMode).toBe("hands_free");
  expect(h.legacy).not.toHaveBeenCalled();
  h.controller.suspend();
  h.hotkey("toggle");
  expect(h.bridge.busy).toBe(false);
});

it("drops stale sessions, cancelled actions, mismatched receipts and late callbacks after reconnect", async () => {
  using h = setup();
  h.configure();
  h.hotkey("toggle");
  await Promise.resolve();
  const first = h.sockets[0]!;
  first.dispatchEvent(new Event("open"));
  const sessionId = h.views.at(-1)!.sessionId;
  first.receive({ type: "ready", capabilities: { globalVoiceVersion: 1, sessionId } });
  const request = { ...fixtures.request, sessionId, deadlineMs: Number.MAX_SAFE_INTEGER };
  const result = { ...fixtures.result, sessionId, deadlineMs: Number.MAX_SAFE_INTEGER };
  first.receive(request);
  expect(h.host.at(-1)).toEqual(request);
  expect(h.controller.result({ ...result, turnId: 2 })).toBe(false);
  first.receive({ type: "turn", state: "thinking", turnId: 2 });
  expect(h.host.at(-1)).toMatchObject({ type: "global-action-cancel" });
  expect(h.controller.result(result)).toBe(false);
  first.receive(request);
  first.receive({ ...request, sessionId: "wrong", turnId: 3 });
  expect(h.host.at(-1)).toMatchObject({ type: "global-action-cancel" });
  h.hotkey("toggle");
  h.hotkey("toggle");
  first.receive({ type: "error", fatal: true, message: "late" });
  h.controller.control("end", sessionId);
  expect(h.bridge.busy).toBe(true);
  expect(h.views.at(-1)?.sessionId).not.toBe(sessionId);
  await Promise.resolve();
  h.sockets[1]!.receive({ type: "ready" });
  expect(h.bridge.busy).toBe(false);
  expect(h.views.at(-1)?.state).toBe("error");
});

it("opens only the verified destination, ignores duplicate requests, and cancels on mute and session Escape", async () => {
  using h = setup();
  h.configure();
  h.hotkey("toggle");
  await Promise.resolve();
  const socket = h.sockets[0]!;
  const sessionId = h.views.at(-1)!.sessionId;
  socket.dispatchEvent(new Event("open"));
  socket.receive({ type: "ready", capabilities: { globalVoiceVersion: 1, sessionId } });
  const request = { ...fixtures.request, sessionId, deadlineMs: Number.MAX_SAFE_INTEGER };
  const result = { ...fixtures.result, sessionId, deadlineMs: Number.MAX_SAFE_INTEGER };
  socket.receive(request);
  h.controller.control("open", sessionId);
  expect(h.open).not.toHaveBeenCalled();
  expect(
    h.controller.result({ ...result, receipt: { ...result.receipt, environmentId: "other" } }),
  ).toBe(false);
  expect(h.controller.result(result)).toBe(true);
  expect(h.views.at(-1)?.actionPill).toBe("Sent · Matter lead · Mac");
  h.controller.control("open", sessionId);
  expect(h.open).toHaveBeenCalledWith("mac", "lead");
  socket.receive(request);
  expect(h.host.filter((e) => e.type === "global-action")).toHaveLength(1);
  socket.receive({ ...request, actionId: "next" });
  h.controller.control("mute", sessionId);
  expect(h.host.at(-1)).toMatchObject({ type: "global-action-cancel", actionId: "next" });
  h.mic();
  expect(socket.sent.at(-1)).toEqual({ type: "cancel" });
  h.escape("old");
  expect(h.bridge.busy).toBe(true);
  h.escape(sessionId);
  expect(h.bridge.busy).toBe(false);
  expect(h.views.at(-1)).toBeNull();
});

it("keeps explicit legacy chat starts scoped and refuses to replace them with a gesture", async () => {
  using h = setup();
  h.configure();
  h.bridge.start({ mode: "handsfree", activeThreadId: "chat" });
  h.hotkey("toggle");
  expect(h.host).toEqual([]);
  expect(h.views.at(-1)?.state).toBe("error");
  h.hotkey("toggle");
  await Promise.resolve();
  const socket = h.sockets[0]!;
  socket.dispatchEvent(new Event("open"));
  h.mic();
  expect(socket.sent[0]).toEqual({
    type: "start",
    mode: "handsfree",
    activeThreadId: "chat",
    apps: [],
  });
  expect(socket.sent[1]).toBeInstanceOf(Uint8Array);
  h.bridge.stop();
});
