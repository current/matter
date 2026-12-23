import {
  VOICE_IDLE_END_MS,
  selectVisibleVoiceWorkItems,
  type VoiceRuntimeEvent,
  type VoiceRuntimeWorkItem,
} from "@t3tools/client-runtime/matter/voice-runtime";
import type { VoiceTranscriptMessage } from "@t3tools/client-runtime/matter/voice-transcript";
import { EnvironmentId } from "@t3tools/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  finishThreadRequestFocus,
  matchesThreadRequestFocus,
  pendingThreadRequestFocus,
  requestThreadRequestFocus,
  resolveRuntimeRequestRunId,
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
    cancelLaunch: () => undefined,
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
  const pickConnection = vi.fn((preferred: string | null): { environmentId: string } | null => ({
    environmentId: preferred ?? "env-mac",
  }));
  const saveTranscript = vi.fn(
    async (
      _host: { environmentId: string },
      _thread: string,
      _message: VoiceTranscriptMessage,
    ) => {},
  );
  const activityLabel = vi.fn(({ phase }: { phase: string }): string | Promise<string> => phase);
  const controller = createVoiceModeController({
    native,
    pickConnection,
    fetchSocketUrl: (prepared, signal) => fetchSocketUrlImpl(prepared, signal),
    saveTranscript,
    currentOrbStyle: () => "sphere",
    playHaptic: () => undefined,
    linkToPath: (href) => {
      linkedPaths.push(href);
    },
    activityLabel,
    messages: {
      connectToMachine: () => "Connect to a machine to use Voice Mode.",
      connectToChatMachine: () => "Connect to this chat's machine to use Voice Mode.",
      couldntConnectPrefix: () => "Voice Mode couldn't connect:",
    },
    now: () => clockMs,
  });

  return {
    controller,
    activityLabel,
    pickConnection,
    saveTranscript,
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

    // Bot persona name and configured voice propagate to native.start and re-scope when voice changes.
    h.controller.startVoiceMode({
      environmentId: ENV,
      threadId: "matter-bot-atlas",
      title: "Atlas",
      expectedBotId: "atlas",
      botName: "Atlas",
      botVoice: "voice-123",
    });
    await flushMicrotasks();
    expect(h.startCalls[3]).toMatchObject({
      expectedBotId: "atlas",
      botName: "Atlas",
      voiceId: "voice-123",
    });

    h.controller.startVoiceMode({
      environmentId: ENV,
      threadId: "matter-bot-atlas",
      title: "Atlas",
      expectedBotId: "atlas",
      botName: "Atlas",
      botVoice: "voice-456",
    });
    await flushMicrotasks();
    expect(h.startCalls).toHaveLength(5);
    expect(h.startCalls[4]).toMatchObject({
      expectedBotId: "atlas",
      botName: "Atlas",
      voiceId: "voice-456",
    });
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
    const snap1 = pendingThreadRequestFocus("env-mac:thread-1");
    const snap2 = pendingThreadRequestFocus("env-mac:thread-1");
    expect(snap1).toEqual({
      runId: "run-42",
      requestId: "req-99",
    });
    // `useSyncExternalStore` requires `Object.is` referential stability when state has not mutated.
    expect(Object.is(snap1, snap2)).toBe(true);
    expect(
      Object.is(
        pendingThreadRequestFocus("env-mac:other"),
        pendingThreadRequestFocus("env-mac:other"),
      ),
    ).toBe(true);

    // Matching honors `runId` when present so a request from another run cannot false-match.
    expect(matchesThreadRequestFocus(snap1, { requestId: "req-99", runId: "run-42" })).toBe(true);
    expect(matchesThreadRequestFocus(snap1, { requestId: "req-99", runId: "run-other" })).toBe(
      false,
    );
    expect(matchesThreadRequestFocus(snap1, { requestId: "req-other", runId: "run-42" })).toBe(
      false,
    );
    expect(matchesThreadRequestFocus(snap1, { requestId: "req-99", runId: null })).toBe(true);

    // Projection runId resolution checks turnItems first, then runtimeRequests -> execution nodes.
    expect(
      resolveRuntimeRequestRunId(
        {
          runtimeRequests: [{ id: "req-99", nodeId: "node-1" }],
          nodes: [{ id: "node-1", runId: "run-from-node" }],
          turnItems: [{ type: "approval_request", requestId: "req-99", runId: "run-from-item" }],
        },
        "req-99",
      ),
    ).toBe("run-from-item");
    expect(
      resolveRuntimeRequestRunId(
        {
          runtimeRequests: [{ id: "req-99", nodeId: "node-1" }],
          nodes: [{ id: "node-1", runId: "run-from-node" }],
          turnItems: [],
        },
        "req-99",
      ),
    ).toBe("run-from-node");

    // Finishing with a mismatched runId keeps the pending focus intact.
    finishThreadRequestFocus("env-mac:thread-1", "req-99", "run-other");
    expect(Object.is(pendingThreadRequestFocus("env-mac:thread-1"), snap1)).toBe(true);

    // Mutating to a new target replaces the cached snapshot reference stably.
    requestThreadRequestFocus("env-mac:thread-1", { runId: "run-43", requestId: "req-100" });
    const snap3 = pendingThreadRequestFocus("env-mac:thread-1");
    const snap4 = pendingThreadRequestFocus("env-mac:thread-1");
    expect(Object.is(snap1, snap3)).toBe(false);
    expect(Object.is(snap3, snap4)).toBe(true);

    finishThreadRequestFocus("env-mac:thread-1", "req-100", "run-43");
    expect(pendingThreadRequestFocus("env-mac:thread-1")).toBeNull();
  });

  it("End cancels pending Control Center reads, including failures after another start", async () => {
    const h = makeHarness();
    const chat = { environmentId: ENV, threadId: "thread-1", title: "Chat" };
    const first = deferred<typeof chat>();
    const start = h.controller.handleStartIntent(() => first.promise);
    h.controller.endVoiceMode();
    first.resolve(chat);
    await start;
    await flushMicrotasks();
    expect(h.dismissCount).toBe(1);
    expect(h.startCalls).toHaveLength(0);
    expect(h.controller.getSnapshot().runtime.open).toBe(false);

    const second = deferred<typeof chat>();
    const stale = h.controller.handleStartIntent(() => second.promise);
    h.controller.endVoiceMode();
    h.controller.startVoiceMode(chat);
    second.reject(new Error("read failed"));
    await stale;
    expect(h.dismissCount).toBe(2);
    expect(h.startCalls).toHaveLength(1);
    h.controller.endVoiceMode();
  });

  it("pins standalone reconnects to the original host and releases it on End", async () => {
    const h = makeHarness();
    const hosts: string[] = [];
    h.setFetchSocketUrl(async ({ environmentId }) => {
      hosts.push(environmentId);
      return "wss://host/voice";
    });
    const standalone = { environmentId: null, threadId: null, title: null };
    h.controller.startVoiceMode(standalone);
    await flushMicrotasks();
    h.pickConnection.mockReturnValueOnce({ environmentId: "other" });
    h.emit({ type: "reconnecting", attempt: 1, deadlineAt: START_MS + 30_000, reason: "network" });
    await vi.advanceTimersByTimeAsync(1500);
    expect(hosts).toEqual([ENV, ENV]);
    h.controller.endVoiceMode();
    h.pickConnection.mockReturnValue({ environmentId: "other" });
    h.controller.startVoiceMode(standalone);
    await flushMicrotasks();
    expect(hosts).toEqual([ENV, ENV, "other"]);
    h.controller.endVoiceMode();
  });

  it("retains a final turn while offline and flushes a failed retry on End", async () => {
    const h = makeHarness();
    h.controller.startVoiceMode({ environmentId: ENV, threadId: "chat", title: null });
    await flushMicrotasks();
    h.pickConnection.mockReturnValueOnce(null);
    h.emit({ type: "transcript", text: "Remember this", final: true });
    await vi.advanceTimersByTimeAsync(800);
    expect(h.saveTranscript).not.toHaveBeenCalled();
    h.saveTranscript.mockRejectedValueOnce(new Error("offline"));
    h.emit({
      type: "ready",
      version: 2,
      mode: "live",
      processingActive: true,
      captureReady: true,
      recognitionReady: true,
      playbackReady: true,
      muted: false,
    });
    await flushMicrotasks();
    expect(h.saveTranscript).toHaveBeenCalledTimes(1);
    h.controller.endVoiceMode();
    expect(h.saveTranscript).toHaveBeenCalledTimes(2);
    expect(h.saveTranscript.mock.calls[1]).toEqual(h.saveTranscript.mock.calls[0]);
    expect(h.saveTranscript).toHaveBeenCalledWith(
      { environmentId: ENV },
      "chat",
      expect.objectContaining({ text: "Remember this" }),
    );
  });

  it("retries a final turn on host recovery even after the call ended offline", async () => {
    const h = makeHarness();
    h.controller.startVoiceMode({ environmentId: ENV, threadId: "chat", title: null });
    await flushMicrotasks();
    h.pickConnection.mockReturnValueOnce(null);
    h.emit({ type: "transcript", text: "Last words", final: true });
    h.controller.endVoiceMode();
    expect(h.saveTranscript).not.toHaveBeenCalled();
    h.controller.retryTranscriptSaves();
    await flushMicrotasks();
    h.controller.retryTranscriptSaves();
    expect(h.saveTranscript).toHaveBeenCalledTimes(1);
    expect(h.saveTranscript).toHaveBeenCalledWith(
      { environmentId: ENV },
      "chat",
      expect.objectContaining({ text: "Last words" }),
    );
  });

  it("saves the latest reply after an overlapping write even when another chat opens", async () => {
    const h = makeHarness();
    const first = deferred<void>();
    h.saveTranscript.mockReturnValueOnce(first.promise);
    h.controller.startVoiceMode({ environmentId: ENV, threadId: "chat", title: null });
    h.emit({ type: "reply", text: "Part" });
    await vi.advanceTimersByTimeAsync(800);
    h.emit({ type: "reply", text: "Part two" });
    h.emit({ type: "interrupted" });
    h.controller.startVoiceMode({
      environmentId: EnvironmentId.make("other"),
      threadId: "chat",
      title: null,
    });
    expect(h.saveTranscript).toHaveBeenCalledTimes(1);
    first.resolve();
    await flushMicrotasks();
    expect(h.saveTranscript).toHaveBeenCalledTimes(2);
    expect(h.saveTranscript).toHaveBeenLastCalledWith({ environmentId: ENV }, "chat", {
      ...h.saveTranscript.mock.calls[0]![2],
      text: "Part two",
      cut: true,
    });
    h.controller.endVoiceMode();
  });

  it("refreshes an unchanged activity on locale change and ignores late label resolutions", async () => {
    const h = makeHarness();
    const stale = deferred<string>();
    h.activityLabel.mockReturnValueOnce(stale.promise);
    h.controller.startVoiceMode({ environmentId: ENV, threadId: "chat", title: null });
    h.activityLabel.mockResolvedValueOnce("Verbinden…");
    h.controller.refreshActivityLabel();
    await flushMicrotasks();
    expect(h.presentedActivities.map((activity) => activity.label)).toEqual(["Verbinden…"]);
    h.controller.endVoiceMode();
    stale.resolve("Connecting…");
    await flushMicrotasks();
    expect(h.presentedActivities).toHaveLength(1);
  });

  it("resumes the interrupted call and waits for its job replay before showing controls", async () => {
    const h = makeHarness();
    h.controller.startVoiceMode({ environmentId: ENV, threadId: "chat", title: null });
    await flushMicrotasks();
    const work: VoiceRuntimeWorkItem = {
      taskId: "task",
      turnId: 1,
      environmentId: ENV,
      threadId: "chat",
      runId: "run",
      revision: 1,
      status: "running",
      summary: "Job",
    };
    h.emit({ type: "work", work });
    h.emit({ type: "system", kind: "interrupted" });
    h.controller.resumeVoiceMode();
    await flushMicrotasks();
    expect(h.startCalls[1]?.sessionId).toBe(h.startCalls[0]!.sessionId);
    h.emit({
      type: "ready",
      version: 2,
      mode: "live",
      processingActive: true,
      captureReady: true,
      recognitionReady: true,
      playbackReady: true,
      muted: false,
    });
    expect(h.controller.getSnapshot().runtime.workItems).toEqual([]);
    h.emit({ type: "work", work });
    h.controller.cancelVoiceWork("task");
    expect(h.cancelWorkCalls).toEqual(["task"]);
    h.controller.endVoiceMode();
  });

  it("handles Control Center start intent cleanly when a prior failed session is still open", async () => {
    const h = makeHarness();
    h.controller.startVoiceMode({ environmentId: ENV, threadId: "thread-1", title: "Chat" });
    await flushMicrotasks();
    const firstEpoch = h.controller.getSnapshot().runtime.epoch;

    h.emit({
      type: "error",
      fatal: true,
      message: "Voice Mode lost its connection.",
      epoch: firstEpoch,
    });
    expect(h.controller.getSnapshot().runtime.open).toBe(true);
    expect(h.controller.getSnapshot().runtime.status).toBe("idle");
    h.clearActivityLog();

    // Control Center / Live Activity `start` intent restarts cleanly instead of leaving a
    // connecting Live Activity stranded behind an open failed session.
    await h.controller.handleStartIntent(() => ({
      environmentId: ENV,
      threadId: "thread-1",
      title: "Chat",
    }));
    await flushMicrotasks();

    expect(h.controller.getSnapshot().runtime.epoch).toBe(firstEpoch + 1);
    expect(h.controller.getSnapshot().runtime.status).toBe("connecting");
    expect(h.startCalls).toHaveLength(2);
    expect(h.presentedActivities).toHaveLength(1);
    expect(h.dismissCount).toBe(0);

    // While actively listening, a duplicate start intent resyncs the Live Activity without restarting.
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
      epoch: firstEpoch + 1,
    });
    h.clearActivityLog();
    await h.controller.handleStartIntent(() => ({
      environmentId: ENV,
      threadId: "thread-1",
      title: "Chat",
    }));
    expect(h.startCalls).toHaveLength(2);
    expect(h.presentedActivities).toHaveLength(1);
    expect(h.presentedActivities[0]?.phase).toBe("listening");

    // When closed and resolved scope is incomplete, the connecting placeholder is dismissed.
    h.controller.endVoiceMode();
    h.clearActivityLog();
    await h.controller.handleStartIntent(() => ({
      environmentId: null,
      threadId: "thread-orphan",
      title: null,
    }));
    expect(h.dismissCount).toBe(1);
    expect(h.controller.getSnapshot().runtime.open).toBe(false);
  });

  it("waits for a machine that is still connecting when Control Center launches the app", async () => {
    const h = makeHarness();
    h.pickConnection.mockReturnValue(null);
    await h.controller.handleStartIntent(() => ({
      environmentId: ENV,
      threadId: "thread-1",
      title: "Chat",
    }));
    await vi.advanceTimersByTimeAsync(3_000);
    expect(h.startCalls).toHaveLength(0);
    expect(h.controller.getSnapshot().runtime).toMatchObject({ status: "connecting", error: null });

    h.pickConnection.mockReturnValue({ environmentId: ENV });
    await vi.advanceTimersByTimeAsync(250);
    expect(h.startCalls).toHaveLength(1);
    h.controller.endVoiceMode();

    h.pickConnection.mockReturnValue(null);
    h.controller.startVoiceMode({ environmentId: ENV, threadId: "thread-1", title: "Chat" });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(h.startCalls).toHaveLength(1);
    expect(h.controller.getSnapshot().runtime.error).toBe(
      "Connect to this chat's machine to use Voice Mode.",
    );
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
    expect(h.dismissCount).toBe(1);
    h.controller.endVoiceMode();
  });
});
