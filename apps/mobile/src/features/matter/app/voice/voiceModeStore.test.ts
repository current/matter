import {
  VOICE_IDLE_END_MS,
  selectVisibleVoiceWorkItems,
  type VoiceRuntimeEvent,
  type VoiceRuntimeWorkItem,
} from "@t3tools/client-runtime/matter/voice-runtime";
import { EnvironmentId } from "@t3tools/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  finishThreadRequestFocus,
  pendingThreadRequestFocus,
} from "../../../threads/threadRequestFocus";
import {
  buildVoiceApprovalChatHref,
  createVoiceModeController,
  type VoiceRuntimeNativeModule,
} from "./voiceModeController";

const ENV = EnvironmentId.make("env-mac");
const START_MS = 1_700_000_000_000;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushMicrotasks() {
  await Promise.resolve();
  await Promise.resolve();
}

function makeHarness() {
  let eventListener: ((event: VoiceRuntimeEvent) => void) | null = null;
  const startCalls: Array<Parameters<VoiceRuntimeNativeModule["start"]>[0]> = [];
  const reconnectCalls: Array<Parameters<VoiceRuntimeNativeModule["reconnect"]>[0]> = [];
  const cancelWorkCalls: string[] = [];
  const presentedActivities: Array<Parameters<VoiceRuntimeNativeModule["presentActivity"]>[0]> = [];
  const linkedPaths: string[] = [];
  let stopCount = 0;
  let dismissCount = 0;
  let fetchSocketUrlImpl: (
    prepared: { readonly environmentId: string },
    signal?: AbortSignal,
  ) => Promise<string> = async () => "wss://host/api/mattr/voice-assistant/runtime";

  const native: VoiceRuntimeNativeModule = {
    supportsLiveActivities: true,
    start: (options) => {
      startCalls.push(options);
    },
    reconnect: (options) => {
      reconnectCalls.push(options);
    },
    stop: () => {
      stopCount += 1;
    },
    setMuted: () => undefined,
    stopSpeech: () => undefined,
    cancelWork: (taskId) => {
      cancelWorkCalls.push(taskId);
    },
    cancel: () => undefined,
    cancelLaunch: () => undefined,
    pttEnd: () => undefined,
    prewarmOrb: () => undefined,
    presentActivity: (content) => {
      presentedActivities.push(content);
    },
    dismissActivity: () => {
      dismissCount += 1;
    },
    addListener: (event, listener) => {
      if (event === "onVoiceEvent") {
        eventListener = listener as (event: VoiceRuntimeEvent) => void;
      }
      return { remove: () => undefined };
    },
  };

  let clockMs = START_MS;
  const controller = createVoiceModeController({
    native,
    pickConnection: (preferred) => ({ environmentId: preferred ?? "env-mac" }),
    fetchSocketUrl: (prepared, signal) => fetchSocketUrlImpl(prepared, signal),
    saveTranscript: async () => undefined,
    currentOrbStyle: () => "sphere",
    playHaptic: () => undefined,
    linkToPath: (href) => {
      linkedPaths.push(href);
    },
    activityLabel: ({ phase }) => phase,
    messages: {
      connectToMachine: () => "Connect to a machine to use Voice Mode.",
      connectToChatMachine: () => "Connect to this chat's machine to use Voice Mode.",
      couldntConnectPrefix: () => "Voice Mode couldn't connect:",
    },
    now: () => clockMs,
  });

  return {
    controller,
    startCalls,
    reconnectCalls,
    cancelWorkCalls,
    presentedActivities,
    linkedPaths,
    get stopCount() {
      return stopCount;
    },
    get dismissCount() {
      return dismissCount;
    },
    clearActivityLog() {
      presentedActivities.length = 0;
      dismissCount = 0;
    },
    setFetchSocketUrl(
      fn: (prepared: { readonly environmentId: string }, signal?: AbortSignal) => Promise<string>,
    ) {
      fetchSocketUrlImpl = fn;
    },
    advanceClock(ms: number) {
      clockMs += ms;
    },
    emit(event: VoiceRuntimeEvent) {
      eventListener?.(event);
    },
  };
}

describe("voiceModeController regression suite", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(START_MS);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("propagates expectedBotId to native.start and re-scopes when switching bots or bot vs coding chat", async () => {
    const h = makeHarness();
    h.controller.startVoiceMode({
      environmentId: ENV,
      threadId: "matter-bot-atlas",
      title: "Atlas",
      expectedBotId: "atlas",
    });
    await flushMicrotasks();

    expect(h.startCalls).toHaveLength(1);
    expect(h.startCalls[0]).toMatchObject({
      activeThreadId: "matter-bot-atlas",
      expectedBotId: "atlas",
    });

    // Same bot scope does not restart an active session.
    h.controller.startVoiceMode({
      environmentId: ENV,
      threadId: "matter-bot-atlas",
      title: "Atlas",
      expectedBotId: "atlas",
    });
    await flushMicrotasks();
    expect(h.startCalls).toHaveLength(1);

    // Switching bot identity re-scopes cleanly.
    h.controller.startVoiceMode({
      environmentId: ENV,
      threadId: "matter-bot-atlas",
      title: "Nova",
      expectedBotId: "nova",
    });
    await flushMicrotasks();
    expect(h.stopCount).toBe(1);
    expect(h.startCalls).toHaveLength(2);
    expect(h.startCalls[1]).toMatchObject({ expectedBotId: "nova" });

    // Switching from a bot to a coding chat (no expectedBotId) also re-scopes cleanly.
    h.controller.startVoiceMode({
      environmentId: ENV,
      threadId: "matter-bot-atlas",
      title: "Coding chat",
      expectedBotId: null,
    });
    await flushMicrotasks();
    expect(h.startCalls).toHaveLength(3);
    expect("expectedBotId" in h.startCalls[2]!).toBe(false);
    h.controller.endVoiceMode();
  });

  it("muting while connecting does NOT abort the initial ticket and starts native with muted: true", async () => {
    const h = makeHarness();
    const ticket = deferred<string>();
    let capturedSignal: AbortSignal | undefined;
    h.setFetchSocketUrl((_prepared, signal) => {
      capturedSignal = signal;
      return ticket.promise;
    });

    h.controller.startVoiceMode({ environmentId: ENV, threadId: "thread-1", title: "Chat" });
    await Promise.resolve();
    expect(capturedSignal).toBeDefined();
    expect(capturedSignal?.aborted).toBe(false);

    h.controller.toggleVoiceMute();
    expect(h.controller.getSnapshot().runtime.muted).toBe(true);
    expect(capturedSignal?.aborted).toBe(false);

    ticket.resolve("wss://host/voice?wsTicket=ok");
    await flushMicrotasks();

    expect(h.startCalls).toHaveLength(1);
    expect(h.startCalls[0]).toMatchObject({
      url: "wss://host/voice?wsTicket=ok",
      muted: true,
    });
    expect(h.controller.getSnapshot().runtime.error).toBeNull();
    h.controller.endVoiceMode();
  });

  it("playback events during reconnect do not abort reconnect work, and ready settles listening", async () => {
    const h = makeHarness();
    h.controller.startVoiceMode({ environmentId: ENV, threadId: "thread-1", title: "Chat" });
    await flushMicrotasks();
    const epoch = h.controller.getSnapshot().runtime.epoch;

    h.emit({
      type: "ready",
      version: 2,
      mode: "live",
      processingActive: true,
      routeClass: "headphones",
      captureReady: true,
      recognitionReady: true,
      playbackReady: true,
      muted: false,
      epoch,
    });
    expect(h.controller.getSnapshot().runtime.status).toBe("listening");

    const reconnectTicket = deferred<string>();
    let reconnectSignal: AbortSignal | undefined;
    h.setFetchSocketUrl((_prepared, signal) => {
      reconnectSignal = signal;
      return reconnectTicket.promise;
    });

    h.emit({
      type: "reconnecting",
      attempt: 1,
      deadlineAt: START_MS + 30_000,
      reason: "network",
      epoch,
    });
    expect(h.controller.getSnapshot().runtime.reconnecting).toBe(true);
    expect(h.controller.getSnapshot().runtime.status).toBe("connecting");

    h.advanceClock(500);
    await vi.advanceTimersByTimeAsync(500);
    expect(reconnectSignal).toBeDefined();
    expect(reconnectSignal?.aborted).toBe(false);

    // Late playback status events must NOT abort the active reconnect ticket fetch.
    h.emit({ type: "status", status: "listening", mode: "handsfree", epoch });
    h.emit({ type: "status", status: "speaking", mode: "handsfree", epoch });
    expect(h.controller.getSnapshot().runtime.reconnecting).toBe(true);
    expect(reconnectSignal?.aborted).toBe(false);

    reconnectTicket.resolve("wss://host/voice?wsTicket=reconnected");
    await flushMicrotasks();
    expect(h.reconnectCalls).toEqual([{ url: "wss://host/voice?wsTicket=reconnected", epoch }]);

    // Receiving `ready` settles status to listening directly.
    h.emit({
      type: "ready",
      version: 2,
      mode: "live",
      processingActive: true,
      routeClass: "headphones",
      captureReady: true,
      recognitionReady: true,
      playbackReady: true,
      muted: false,
      epoch,
    });
    expect(h.controller.getSnapshot().runtime.reconnecting).toBe(false);
    expect(h.controller.getSnapshot().runtime.status).toBe("listening");
    h.controller.endVoiceMode();
  });

  it("dismisses Live Activities on terminal failures/expiry and prevents JS re-presentation until restart", async () => {
    const h = makeHarness();
    h.controller.startVoiceMode({ environmentId: ENV, threadId: "thread-1", title: "Chat" });
    await flushMicrotasks();
    const epoch = h.controller.getSnapshot().runtime.epoch;

    h.emit({
      type: "ready",
      version: 2,
      mode: "live",
      processingActive: true,
      routeClass: "speaker",
      captureReady: true,
      recognitionReady: true,
      playbackReady: true,
      muted: false,
      epoch,
    });
    expect(h.presentedActivities.length).toBeGreaterThan(0);
    h.clearActivityLog();

    h.emit({ type: "error", fatal: true, message: "Lease expired.", epoch });
    expect(h.dismissCount).toBe(1);
    expect(h.presentedActivities).toHaveLength(0);

    // Subsequent events on the terminated epoch must never re-present the Live Activity.
    h.emit({ type: "status", status: "idle", mode: null, reason: "expired", epoch });
    h.emit({
      type: "route",
      output: "Speaker",
      kind: "speaker",
      processingActive: true,
      effectiveMode: "live",
      epoch,
    });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(h.presentedActivities).toHaveLength(0);

    // Explicit user restart bumps epoch and presents a fresh Live Activity.
    h.controller.resumeVoiceMode();
    await flushMicrotasks();
    expect(h.presentedActivities).toHaveLength(1);
    h.controller.endVoiceMode();
  });

  it("validates and preserves runId and requestId when opening approval chat", () => {
    const h = makeHarness();
    expect(
      buildVoiceApprovalChatHref({
        environmentId: "env-mac",
        threadId: "thread-1",
        runId: "",
        requestId: "req-1",
      }),
    ).toBeNull();
    expect(
      buildVoiceApprovalChatHref({
        environmentId: "env-mac",
        threadId: "thread-1",
        runId: "run-1",
        requestId: undefined,
      }),
    ).toBeNull();
    expect(
      h.controller.openVoiceApprovalChat({
        environmentId: "env-mac",
        threadId: "thread-1",
        runId: "run-1",
        requestId: "",
      }),
    ).toBe(false);
    expect(h.linkedPaths).toHaveLength(0);

    const opened = h.controller.openVoiceApprovalChat({
      environmentId: "env-mac",
      threadId: "thread-1",
      runId: "run-42",
      requestId: "req-99",
    });
    expect(opened).toBe(true);
    expect(h.linkedPaths).toEqual(["/threads/env-mac/thread-1?runId=run-42&requestId=req-99"]);
    expect(pendingThreadRequestFocus("env-mac:thread-1")).toEqual({
      runId: "run-42",
      requestId: "req-99",
    });

    finishThreadRequestFocus("env-mac:thread-1", "req-99");
    expect(pendingThreadRequestFocus("env-mac:thread-1")).toBeNull();
  });

  it("refuses offline work cancellation and exposes all 4 concurrent jobs cleanly", async () => {
    const h = makeHarness();
    h.controller.startVoiceMode({ environmentId: ENV, threadId: "thread-1", title: "Chat" });
    await flushMicrotasks();
    const epoch = h.controller.getSnapshot().runtime.epoch;

    const jobs: VoiceRuntimeWorkItem[] = [1, 2, 3, 4].map((index) => ({
      taskId: `task-${index}`,
      turnId: index,
      environmentId: "env-mac",
      threadId: `thread-${index}`,
      runId: `run-${index}`,
      revision: 1,
      status: "running",
      summary: `Job ${index}`,
    }));

    // While still connecting (offline), cancelVoiceWork must not send or display cancelling.
    for (const work of jobs) {
      h.emit({ type: "work", work, epoch });
    }
    h.controller.cancelVoiceWork("task-1");
    expect(h.cancelWorkCalls).toEqual([]);
    expect(h.controller.getSnapshot().runtime.cancellingTaskIds).toEqual([]);

    const completedOlder: VoiceRuntimeWorkItem = {
      taskId: "task-0",
      turnId: 0,
      environmentId: "env-mac",
      threadId: "thread-0",
      runId: "run-0",
      revision: 2,
      status: "completed",
      summary: "Done earlier",
    };
    const visible = selectVisibleVoiceWorkItems([completedOlder, ...jobs]);
    expect(visible.map((item) => item.taskId)).toEqual(["task-1", "task-2", "task-3", "task-4"]);

    // Once ready/online, cancelVoiceWork sends command and tracks local cancelling separately.
    h.emit({
      type: "ready",
      version: 2,
      mode: "live",
      processingActive: true,
      routeClass: "speaker",
      captureReady: true,
      recognitionReady: true,
      playbackReady: true,
      muted: false,
      epoch,
    });
    h.controller.cancelVoiceWork("task-2");
    expect(h.cancelWorkCalls).toEqual(["task-2"]);
    expect(h.controller.getSnapshot().runtime.cancellingTaskIds).toEqual(["task-2"]);
    expect(
      h.controller.getSnapshot().runtime.workItems.find((item) => item.taskId === "task-2")?.status,
    ).toBe("running");
    h.controller.endVoiceMode();
  });

  it("preserves the idle watchdog across recoverable/transient non-fatal errors", async () => {
    const h = makeHarness();
    h.controller.startVoiceMode({ environmentId: ENV, threadId: "thread-1", title: "Chat" });
    await flushMicrotasks();
    const epoch = h.controller.getSnapshot().runtime.epoch;

    h.emit({
      type: "ready",
      version: 2,
      mode: "live",
      processingActive: true,
      routeClass: "speaker",
      captureReady: true,
      recognitionReady: true,
      playbackReady: true,
      muted: false,
      epoch,
    });

    h.emit({
      type: "error",
      fatal: false,
      message: "I couldn't confirm cancellation. Check chat.",
      epoch,
    });
    expect(h.controller.getSnapshot().runtime.paused).toBe(false);
    expect(h.controller.getSnapshot().runtime.status).toBe("listening");

    h.advanceClock(VOICE_IDLE_END_MS + 30_000);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(h.controller.getSnapshot().runtime.paused).toBe(true);
    expect(h.controller.getSnapshot().runtime.pausedBy).toBe("idle");
    h.controller.endVoiceMode();
  });
});
