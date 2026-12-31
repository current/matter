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
} from "@t3tools/contracts/matterGlobalVoice";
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
  const island = { ...DEFAULT_ISLAND_SETTINGS, enabled: true };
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
  const writes = vi.fn<(frame: Uint8Array) => void>();
  const helper = Object.assign(new NodeEvents.EventEmitter(), {
    stdout,
    stderr: new NodeEvents.EventEmitter(),
    stdin: Object.assign(new NodeEvents.EventEmitter(), { writable: true, write: writes }),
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
    writes,
    stdout,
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
  expect(h.views.at(-1)?.actionPill).toBe("Sent · Main thread · Mac");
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
  expect(socket.sent).toHaveLength(1);
  socket.receive({ type: "ready" });
  expect(socket.sent[0]).toMatchObject({
    voice: { version: 2 },
    type: "start",
    mode: "handsfree",
    activeThreadId: "chat",
    apps: [],
  });
  expect(socket.sent[1]).toBeInstanceOf(Uint8Array);
  h.bridge.stop();
});

const readyKey = {
  version: 2,
  environmentId: "mac",
  sessionId: "call",
  ownerId: "owner",
  epoch: 1,
  resumeHandle: "first",
  micSeq: 0,
  eventSeq: 1,
  playedSamples: 0,
  mode: "live",
  muted: false,
};

it("numbers buffered audio before release and deduplicates independent work revisions", async () => {
  using h = setup();
  h.bridge.start({ mode: "ptt", held: true, endpointPreset: "patient" });
  h.mic();
  h.mic();
  h.bridge.pttEnd();
  await Promise.resolve();
  const socket = h.sockets[0]!;
  socket.dispatchEvent(new Event("open"));
  expect(socket.sent).toHaveLength(1);
  expect(socket.sent[0]).toMatchObject({ voice: { version: 2, endpointPreset: "patient" } });
  socket.receive({ type: "ready", voice: readyKey });
  expect(socket.sent[3]).toMatchObject({ type: "ptt-end", throughMicSeq: 2 });
  for (const i of [1, 2])
    expect(new DataView((socket.sent[i] as Uint8Array).buffer).getUint32(0, true)).toBe(i);
  const work = {
    type: "work",
    epoch: 1,
    environmentId: "mac",
    threadId: "t",
    taskId: "a",
    runId: "1",
    revision: 1,
    status: "running",
    turnId: 1,
    summary: "First",
  };
  socket.receive({ ...work, eventSeq: 2 });
  socket.receive({ ...work, eventSeq: 3, taskId: "b", summary: "Second" });
  socket.receive({ ...work, eventSeq: 4 });
  socket.receive({ ...work, eventSeq: 5, revision: 2, epoch: 0 });
  expect(
    h.legacy.mock.calls
      .map(([e]) => e)
      .filter((e) => e.type === "work")
      .map((e) => e.summary),
  ).toEqual(["First", "Second"]);
});

it("resumes from acknowledged playback after dropping an outbound playback report", async () => {
  vi.useFakeTimers();
  try {
    using h = setup();
    h.bridge.start({ mode: "handsfree" });
    await Promise.resolve();
    const socket = h.sockets[0]!;
    socket.dispatchEvent(new Event("open"));
    socket.receive({ type: "ready", voice: readyKey });
    socket.dispatchEvent(
      new MessageEvent("message", { data: new Uint8Array([1, 0, 0, 0, 0, 0]).buffer }),
    );
    h.stdout.emit(
      "data",
      encodeVoiceJsonFrame({
        type: "playback",
        turnId: 1,
        event: "stalled",
        at: 200,
        playedMs: 120,
      }),
    );
    expect(socket.sent.at(-1)).toMatchObject({ type: "playback", playedSamples: 2880 });
    socket.dispatchEvent(new Event("close"));
    expect(h.legacy).toHaveBeenCalledWith({ type: "reconnecting", audioGap: true });
    await vi.advanceTimersByTimeAsync(500);
    const next = h.sockets[1]!;
    next.dispatchEvent(new Event("open"));
    expect(next.sent[0]).toMatchObject({
      voice: { resume: { playedSamples: 0, resumeHandle: "first" } },
    });
  } finally {
    vi.useRealTimers();
  }
});

it("keeps work separate from speech and opens only the requested approval", async () => {
  using h = setup();
  h.configure();
  h.hotkey("toggle");
  const sessionId = h.views.at(-1)!.sessionId;
  await Promise.resolve();
  const socket = h.sockets[0]!;
  socket.dispatchEvent(new Event("open"));
  socket.receive({
    type: "ready",
    voice: { ...readyKey, sessionId },
    capabilities: { globalVoiceVersion: 1, sessionId },
  });
  const work = {
    type: "work",
    epoch: 1,
    turnId: 1,
    taskId: "job",
    threadId: "t",
    environmentId: "mac",
    runId: "run",
    title: "Deploy",
    status: "needsInput",
    revision: 1,
    requestId: "req",
    summary: "Waiting",
    eventSeq: 2,
  };
  socket.receive(work);
  socket.receive({ ...work, taskId: "other", threadId: "other", eventSeq: 3 });
  socket.receive({ type: "idle-warning", epoch: 1, eventSeq: 4, micSeq: 0 });
  expect(h.views.at(-1)).toMatchObject({
    notice: "idle-warning",
    work: [{ taskId: "other" }, work],
  });
  h.controller.control("open-work", sessionId, "job");
  expect(h.open).toHaveBeenCalledWith("mac", "t", "req");
  h.controller.control("cancel-work", sessionId, "job");
  h.controller.control("cancel-work", "stale", "other");
  h.controller.control("cancel-work", sessionId, "unknown");
  expect(socket.sent.slice(1)).toEqual([{ type: "cancel-work", taskId: "job" }]);
  expect(h.bridge.busy).toBe(true);
  h.controller.control("stop-speech", sessionId);
  expect(socket.sent.at(-1)).toEqual({ type: "stop-speech" });
  socket.receive({ ...work, eventSeq: 5, status: "cancelled", revision: 2 });
  h.controller.control("cancel-work", sessionId, "job");
  expect(socket.sent).toHaveLength(3);
});

it("restores ducked gain without a result and keeps mute through a rotated resume", async () => {
  vi.useFakeTimers();
  try {
    using h = setup();
    h.bridge.start({ mode: "handsfree" });
    await Promise.resolve();
    const socket = h.sockets[0]!;
    socket.dispatchEvent(new Event("open"));
    socket.receive({ type: "ready", voice: readyKey });
    h.stdout.emit("data", encodeVoiceJsonFrame({ type: "barge-in", at: 7, playedMs: 80 }));
    await vi.advanceTimersByTimeAsync(1500);
    expect(h.writes).toHaveBeenLastCalledWith(encodeVoiceJsonFrame({ type: "unduck" }));
    socket.receive({ type: "ping", epoch: 1, eventSeq: 2, micSeq: 0 });
    h.bridge.setMuted(true);
    socket.dispatchEvent(new Event("close"));
    await vi.advanceTimersByTimeAsync(500);
    const next = h.sockets[1]!;
    next.dispatchEvent(new Event("open"));
    expect(next.sent[0]).toMatchObject({
      voice: { resume: { resumeHandle: "first", eventSeq: 2 } },
    });
    next.receive({
      type: "ready",
      voice: { ...readyKey, epoch: 2, resumeHandle: "second", eventSeq: 3 },
    });
    h.mic();
    expect(next.sent.slice(1)).toEqual([{ type: "mute", muted: true }]);
    h.bridge.setMuted(false);
    h.mic();
    expect(next.sent.at(-1)).toBeInstanceOf(Uint8Array);
  } finally {
    vi.useRealTimers();
  }
});

it("warns before ending an idle global session", async () => {
  vi.useFakeTimers();
  try {
    using h = setup();
    h.configure();
    h.hotkey("toggle");
    await Promise.resolve();
    const socket = h.sockets[0]!;
    socket.dispatchEvent(new Event("open"));
    socket.receive({
      type: "ready",
      capabilities: { globalVoiceVersion: 1, sessionId: h.views.at(-1)!.sessionId },
    });
    await vi.advanceTimersByTimeAsync(570000);
    expect(h.views.at(-1)?.caption).toContain("30");
    await vi.advanceTimersByTimeAsync(30000);
    expect(h.bridge.busy).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});

it.each([true, false])(
  "uses first-frame voice processing evidence (%s) to negotiate overlap",
  async (processingActive) => {
    using h = setup();
    const hello = {
      type: "hello",
      version: "test",
      hotkey: "off",
      outputLatencyMs: 12,
      inputLatencyMs: 5,
      micPermission: "granted",
      apps: [],
      reportsProcessing: true,
    } as const;
    // The helper starts with the first session, so its hello follows the start.
    h.bridge.start({ mode: "handsfree" });
    h.stdout.emit("data", encodeVoiceJsonFrame(hello));
    await Promise.resolve();
    const socket = h.sockets[0]!;
    socket.dispatchEvent(new Event("open"));
    expect(socket.sent).toHaveLength(0);
    const ready = {
      type: "mic-ready",
      requestedAt: Number.MAX_SAFE_INTEGER,
      engineStartedAt: 0,
      firstFrameAt: 1,
      source: "mic",
      processingActive,
    } as const;
    h.stdout.emit("data", encodeVoiceJsonFrame(ready));
    expect(socket.sent[0]).toMatchObject({
      voice: {
        processingActive,
        captureReady: true,
        mode: processingActive ? "live" : "takeTurns",
      },
    });
  },
);

it("keeps a reply's sound out of the microphone after echo cancellation goes, for as long as the new output takes", async () => {
  vi.useFakeTimers();
  try {
    using h = setup();
    const send = (event: Parameters<typeof encodeVoiceJsonFrame>[0]) =>
      h.stdout.emit("data", encodeVoiceJsonFrame(event));
    const micReady = (processingActive: boolean) =>
      ({
        type: "mic-ready",
        requestedAt: Number.MAX_SAFE_INTEGER,
        engineStartedAt: 0,
        firstFrameAt: 1,
        source: "mic",
        processingActive,
      }) as const;
    h.bridge.start({ mode: "handsfree" });
    await Promise.resolve();
    const socket = h.sockets[0]!;
    socket.dispatchEvent(new Event("open"));
    socket.receive({ type: "ready", voice: readyKey });
    send(micReady(true));
    const reply = new Uint8Array(8);
    new DataView(reply.buffer).setUint32(0, 1, true);
    socket.dispatchEvent(new MessageEvent("message", { data: reply.buffer }));
    const heard = () => {
      const before = socket.sent.length;
      h.mic();
      return socket.sent.length > before;
    };
    expect(heard()).toBe(true);
    send(micReady(false));
    send({ type: "playback", turnId: 1, event: "started", at: 1, audibleAt: 301, playedMs: 0 });
    expect(heard()).toBe(false);
    send({ type: "playback", turnId: 1, event: "drained", at: 2, playedMs: 100 });
    await vi.advanceTimersByTimeAsync(850);
    expect(heard()).toBe(false);
    await vi.advanceTimersByTimeAsync(100);
    expect(heard()).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});

it("blames the microphone, not the server, when the microphone is what never came", async () => {
  vi.useFakeTimers();
  try {
    using h = setup();
    const hello = {
      type: "hello",
      version: "test",
      hotkey: "off",
      outputLatencyMs: 12,
      inputLatencyMs: 5,
      micPermission: "granted",
      apps: [],
      reportsProcessing: true,
    } as const;
    h.bridge.start({ mode: "handsfree" });
    h.stdout.emit("data", encodeVoiceJsonFrame(hello));
    await Promise.resolve();
    h.sockets[0]!.dispatchEvent(new Event("open"));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(h.legacy).toHaveBeenCalledWith({
      type: "error",
      message: "The microphone isn't responding. Check the input in Sound settings.",
    });
  } finally {
    vi.useRealTimers();
  }
});
