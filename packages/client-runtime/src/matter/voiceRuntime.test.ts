import { describe, expect, it } from "vite-plus/test";

import {
  activeVoiceWorkItems,
  closeVoiceRuntime,
  isHeadphoneVoiceRoute,
  markVoiceWorkCancelling,
  muteVoiceRuntime,
  openVoiceRuntime,
  reduceVoiceRuntime,
  resolveEffectiveVoiceMode,
  settleVoiceAnswer,
  stopVoiceSpeechState,
  VOICE_IDLE_END_MS,
  VOICE_RUNTIME_CLOSED,
  voiceRuntimeIdle,
  voiceRuntimeSessionInput,
  type VoiceRuntimeEvent,
  type VoiceRuntimeState,
  type VoiceRuntimeWorkItem,
} from "./voiceRuntime.ts";

const run = (events: ReadonlyArray<VoiceRuntimeEvent>, from?: VoiceRuntimeState) =>
  events.reduce(
    (state, event, index) => reduceVoiceRuntime(state, event, 1_000 + index),
    from ?? openVoiceRuntime(VOICE_RUNTIME_CLOSED, 1_000),
  );

describe("voice runtime session", () => {
  it("ignores events while closed", () => {
    expect(reduceVoiceRuntime(VOICE_RUNTIME_CLOSED, { type: "reply", text: "hi" }, 1)).toBe(
      VOICE_RUNTIME_CLOSED,
    );
  });

  it("rejects stale epoch events across status, route, transcript, work and system events", () => {
    const first = openVoiceRuntime(VOICE_RUNTIME_CLOSED, 1_000, { epoch: 1 });
    const second = openVoiceRuntime(first, 2_000, { epoch: 2 });
    const staleEvents: ReadonlyArray<VoiceRuntimeEvent> = [
      { type: "status", status: "idle", mode: null, reason: "closed", epoch: 1 },
      {
        type: "route",
        output: "Old AirPods",
        kind: "bluetooth",
        processingActive: false,
        effectiveMode: "takeTurns",
        epoch: 1,
      },
      { type: "transcript", text: "stale words", final: true, epoch: 1 },
      { type: "error", message: "stale socket error", epoch: 1 },
      { type: "system", kind: "interrupted", epoch: 1 },
      { type: "mic-permission", permission: "denied", epoch: 1 },
      {
        type: "work",
        epoch: 1,
        work: {
          taskId: "stale-task",
          turnId: 1,
          environmentId: "env-1",
          threadId: "thread-1",
          runId: "run-1",
          revision: 1,
          status: "running",
          summary: "Stale task",
        },
      },
    ];
    const afterStale = run(staleEvents, second);
    expect(afterStale).toBe(second);
    expect(afterStale.epoch).toBe(2);
    expect(afterStale.error).toBeNull();
    expect(afterStale.route).toBeNull();
    expect(afterStale.workItems).toEqual([]);
    expect(afterStale.micBlocked).toBe(false);

    // Matching epoch events are accepted normally.
    const active = run(
      [
        {
          type: "route",
          output: "AirPods Pro",
          kind: "bluetooth",
          processingActive: true,
          effectiveMode: "live",
          epoch: 2,
        },
        { type: "status", status: "listening", mode: "handsfree", epoch: 2 },
      ],
      afterStale,
    );
    expect(active.status).toBe("listening");
    expect(active.route?.output).toBe("AirPods Pro");
  });

  it("follows a turn from your words to the spoken reply", () => {
    const heard = run([
      { type: "status", status: "listening", mode: "handsfree" },
      { type: "transcript", text: "what's running", final: false },
    ]);
    expect(voiceRuntimeSessionInput(heard).liveTranscript).toBe("what's running");

    const answered = run(
      [
        { type: "transcript", text: "what's running?", final: true },
        { type: "reply", text: "Two threads" },
        { type: "reply", text: "Two threads are running." },
        { type: "status", status: "speaking", mode: "handsfree" },
      ],
      heard,
    );
    expect(answered.turns.map((turn) => [turn.role, turn.text])).toEqual([
      ["user", "what's running?"],
      ["assistant", "Two threads are running."],
    ]);
    expect(voiceRuntimeSessionInput(answered)).toMatchObject({
      phase: "speaking",
      speaking: true,
      lastUserText: "what's running?",
      lastReply: "Two threads are running.",
      liveTranscript: "",
    });
  });

  it("enters explicit takeTurns mode when hardware AEC fails on speakerphone, not headphones", () => {
    expect(isHeadphoneVoiceRoute("headphones")).toBe(true);
    expect(isHeadphoneVoiceRoute("bluetooth")).toBe(true);
    expect(isHeadphoneVoiceRoute("speaker")).toBe(false);

    expect(
      resolveEffectiveVoiceMode({
        requestedMode: "live",
        routeKind: "speaker",
        processingActive: false,
        bargeIn: true,
      }),
    ).toBe("takeTurns");
    expect(
      resolveEffectiveVoiceMode({
        requestedMode: "live",
        routeKind: "headphones",
        processingActive: false,
        bargeIn: true,
      }),
    ).toBe("live");
    expect(
      resolveEffectiveVoiceMode({
        requestedMode: "live",
        routeKind: "speaker",
        processingActive: true,
        bargeIn: true,
      }),
    ).toBe("live");

    const state = run([
      {
        type: "ready",
        version: 2,
        mode: "live",
        processingActive: false,
        routeClass: "speaker",
        captureReady: true,
        recognitionReady: true,
        playbackReady: true,
        muted: false,
      },
    ]);
    expect(state.protocolVersion).toBe(2);
    expect(state.processingActive).toBe(false);
    expect(state.effectiveMode).toBe("takeTurns");

    const switchedToAirPods = run(
      [
        {
          type: "route",
          output: "AirPods Pro",
          kind: "bluetooth",
          processingActive: true,
          effectiveMode: "live",
        },
      ],
      state,
    );
    expect(switchedToAirPods.effectiveMode).toBe("live");
    expect(switchedToAirPods.processingActive).toBe(true);
  });

  it("a line the server speaks on its own starts a turn of its own", () => {
    const state = run([
      { type: "transcript", text: "start a thread", final: true },
      { type: "reply", text: "Starting it.", turnId: 4 },
      { type: "reply", text: "It's running now.", turnId: 5 },
    ]);
    expect(state.turns.map((turn) => [turn.role, turn.text])).toEqual([
      ["user", "start a thread"],
      ["assistant", "Starting it."],
      ["assistant", "It's running now."],
    ]);
  });

  it("a passing error from the server goes once the session moves on", () => {
    const state = run([
      { type: "status", status: "listening", mode: "handsfree" },
      { type: "error", message: "That app isn't on this phone." },
      { type: "status", status: "thinking", mode: "handsfree" },
    ]);
    expect(state.error).toBeNull();
  });

  it("shows Thinking as soon as the final words arrive, until the runtime answers or it settles", () => {
    const final = run([
      { type: "status", status: "listening", mode: "handsfree" },
      { type: "transcript", text: "hello", final: true },
    ]);
    expect(voiceRuntimeSessionInput(final).phase).toBe("thinking");
    expect(voiceRuntimeSessionInput(settleVoiceAnswer(final)).phase).toBe("listening");
  });

  it("marks a reply cut off by your words", () => {
    const cut = run([
      { type: "status", status: "speaking", mode: "handsfree" },
      { type: "reply", text: "A long answer" },
      { type: "interrupted" },
    ]);
    expect(cut.turns.at(-1)).toMatchObject({ role: "assistant", cut: true });
    expect(voiceRuntimeSessionInput(cut).interrupted).toBe(true);
  });

  it("mute drops words still being heard, clears audio gap, and survives reconnect", () => {
    const hearing = run([
      { type: "status", status: "listening", mode: "handsfree" },
      { type: "transcript", text: "half a sen", final: false },
      { type: "audio-gap", droppedMs: 1_200 },
    ]);
    const muted = muteVoiceRuntime(hearing, true);
    expect(muted.liveTranscript).toBe("");
    expect(muted.audioGapMs).toBe(0);
    expect(
      reduceVoiceRuntime(muted, { type: "transcript", text: "tence", final: true }, 5).turns,
    ).toEqual([]);

    // Reconnect preserves mute and still rejects transcripts while muted.
    const reconnected = run(
      [
        { type: "reconnecting", attempt: 1, deadlineAt: 31_000 },
        {
          type: "ready",
          version: 2,
          mode: "live",
          processingActive: true,
          routeClass: "headphones",
          captureReady: true,
          recognitionReady: true,
          playbackReady: true,
          muted: true,
        },
        { type: "reconnected" },
        { type: "transcript", text: "should never leak", final: true },
      ],
      muted,
    );
    expect(reconnected.muted).toBe(true);
    expect(reconnected.reconnecting).toBe(false);
    expect(reconnected.turns).toEqual([]);
  });

  it("surfaces reconnecting state, honest audio gaps, and expired lease errors", () => {
    const listening = run([{ type: "status", status: "listening", mode: "handsfree" }]);
    const reconnecting = run(
      [{ type: "reconnecting", attempt: 1, deadlineAt: 31_000, reason: "network" }],
      listening,
    );
    expect(reconnecting).toMatchObject({
      reconnecting: true,
      reconnectAttempt: 1,
      reconnectDeadlineAt: 31_000,
      status: "connecting",
      error: null,
    });
    expect(voiceRuntimeIdle(reconnecting, reconnecting.lastActivityAt + VOICE_IDLE_END_MS)).toBe(
      false,
    );

    const gapped = run(
      [
        { type: "audio-gap", droppedMs: 2_400 },
        { type: "reconnected" },
        { type: "status", status: "listening", mode: "handsfree" },
      ],
      reconnecting,
    );
    expect(gapped.reconnecting).toBe(false);
    expect(gapped.audioGapMs).toBe(2_400);

    // Next speech clears the gap notice.
    const nextSpeech = run([{ type: "vad", speech: true }], gapped);
    expect(nextSpeech.audioGapMs).toBe(0);

    // Expired lease drops out of reconnecting into a recoverable error state.
    const expired = run(
      [{ type: "status", status: "idle", mode: null, reason: "expired" }],
      reconnecting,
    );
    expect(expired.reconnecting).toBe(false);
    expect(voiceRuntimeSessionInput(expired).phase).toBe("error");
  });

  it("pauses cleanly on interruption even while thinking or speaking, and recovers on Resume", () => {
    const thinking = run([
      { type: "status", status: "listening", mode: "handsfree" },
      { type: "transcript", text: "deploy this", final: true },
      { type: "status", status: "thinking", mode: "handsfree" },
    ]);
    const pausedThinking = run(
      [
        { type: "status", status: "idle", mode: null, reason: "interrupted" },
        { type: "system", kind: "interrupted" },
      ],
      thinking,
    );
    expect(pausedThinking).toMatchObject({
      paused: true,
      pausedBy: "interruption",
      resumable: false,
      status: "idle",
      answering: false,
    });
    const resumable = run([{ type: "system", kind: "resumable" }], pausedThinking);
    expect(resumable.resumable).toBe(true);
    expect(resumable.paused).toBe(true);

    const resumed = openVoiceRuntime(resumable, 9_000);
    expect(resumed.paused).toBe(false);
    expect(resumed.resumable).toBe(false);
    expect(resumed.epoch).toBe(resumable.epoch + 1);
    expect(resumed.turns).toHaveLength(1);

    const speaking = run([{ type: "status", status: "speaking", mode: "handsfree" }], resumed);
    const pausedSpeaking = run([{ type: "system", kind: "interrupted" }], speaking);
    expect(pausedSpeaking).toMatchObject({
      paused: true,
      pausedBy: "interruption",
      status: "idle",
    });
  });

  it("handles permission denial followed by grant recovery cleanly", () => {
    const opened = openVoiceRuntime(VOICE_RUNTIME_CLOSED, 1_000, { epoch: 1 });
    const denied = run([{ type: "mic-permission", permission: "denied", epoch: 1 }], opened);
    expect(denied.micBlocked).toBe(true);
    expect(denied.status).toBe("idle");
    expect(voiceRuntimeSessionInput(denied).micBlocked).toBe(true);

    const granted = run([{ type: "mic-permission", permission: "granted", epoch: 1 }], denied);
    expect(granted.micBlocked).toBe(false);

    // Returning from Settings calls openVoiceRuntime to reconnect with a fresh epoch.
    const retried = openVoiceRuntime(denied, 5_000, { epoch: 2 });
    expect(retried.micBlocked).toBe(false);
    expect(retried.status).toBe("connecting");
    expect(retried.epoch).toBe(2);
  });

  it("tracks multi-job queued results out of order, approval cards with exact IDs, targeted cancel, and independent stop-speech", () => {
    const jobA: VoiceRuntimeWorkItem = {
      taskId: "task-a",
      turnId: 1,
      environmentId: "env-mac",
      threadId: "thread-code",
      runId: "run-a",
      revision: 1,
      status: "queued",
      summary: "Queued in chat.",
    };
    const jobB: VoiceRuntimeWorkItem = {
      taskId: "task-b",
      turnId: 2,
      environmentId: "env-mac",
      threadId: "thread-bot",
      runId: "run-b",
      revision: 1,
      status: "running",
      summary: "Running tests.",
    };
    let state = run([
      { type: "status", status: "speaking", mode: "handsfree" },
      { type: "work", work: jobA },
      { type: "work", work: jobB },
    ]);
    expect(activeVoiceWorkItems(state).map((item) => item.taskId)).toEqual(["task-a", "task-b"]);

    // Stop speech stops only playback, never cancelling jobs or closing the session.
    const stoppedSpeech = stopVoiceSpeechState(state);
    expect(stoppedSpeech.status).toBe("listening");
    expect(stoppedSpeech.open).toBe(true);
    expect(activeVoiceWorkItems(stoppedSpeech)).toHaveLength(2);

    // Job B finishes before Job A (out-of-order completion), and Job A requests approval.
    state = run(
      [
        {
          type: "work",
          work: { ...jobB, revision: 2, status: "completed", summary: "Tests passed." },
        },
        {
          type: "work",
          work: {
            ...jobA,
            revision: 2,
            status: "needsInput",
            summary: "Approve running deploy script?",
            requestId: "req-42",
          },
        },
      ],
      stoppedSpeech,
    );
    expect(state.pendingApproval).toEqual({
      taskId: "task-a",
      environmentId: "env-mac",
      threadId: "thread-code",
      runId: "run-a",
      requestId: "req-42",
      text: "Approve running deploy script?",
    });
    expect(voiceRuntimeSessionInput(state).approval).toEqual({
      environmentId: "env-mac",
      threadId: "thread-code",
      requestId: "req-42",
      threadTitle: "",
      text: "Approve running deploy script?",
    });

    // Stale lower revision cannot overwrite newer status.
    const afterStaleRev = run(
      [{ type: "work", work: { ...jobB, revision: 1, status: "running" } }],
      state,
    );
    expect(afterStaleRev).toBe(state);

    // Targeted cancel affects only task-a, leaving task-b's completed result intact.
    const cancelling = markVoiceWorkCancelling(state, "task-a");
    expect(cancelling.workItems.find((item) => item.taskId === "task-a")?.status).toBe(
      "cancelling",
    );
    expect(cancelling.workItems.find((item) => item.taskId === "task-b")?.status).toBe("completed");
    expect(cancelling.pendingApproval).toBeNull();

    // Server confirms cancellation with higher revision.
    const cancelled = run(
      [
        {
          type: "work",
          work: { ...jobA, revision: 3, status: "cancelled", summary: "The task stopped." },
        },
      ],
      cancelling,
    );
    expect(cancelled.workItems.find((item) => item.taskId === "task-a")?.status).toBe("cancelled");
    expect(activeVoiceWorkItems(cancelled)).toEqual([]);
  });

  it("a socket that closes by itself leaves an error to retry from", () => {
    const closed = run([
      { type: "status", status: "listening", mode: "handsfree" },
      { type: "status", status: "idle", mode: null, reason: "closed" },
    ]);
    expect(voiceRuntimeSessionInput(closed).phase).toBe("error");
  });

  it("a stop we asked for changes nothing on screen", () => {
    const listening = run([{ type: "status", status: "listening", mode: "handsfree" }]);
    expect(
      reduceVoiceRuntime(
        listening,
        { type: "status", status: "idle", mode: null, reason: "request" },
        9,
      ),
    ).toBe(listening);
  });

  it("keeps the launch line while a launch can be cancelled", () => {
    const pending = run([
      {
        type: "confirm",
        id: "delegate-1",
        text: "Starting a Claude thread to fix it. Say stop to cancel.",
        deadlineAt: 5_000,
        outcome: null,
      },
    ]);
    expect(pending.pendingLaunchId).toBe("delegate-1");
    expect(voiceRuntimeSessionInput(pending)).toMatchObject({
      pendingLaunch: true,
      statusLabel: "Starting a Claude thread to fix it. Say stop to cancel.",
    });
    const started = run(
      [{ type: "confirm", id: "delegate-1", text: "", deadlineAt: 5_000, outcome: "started" }],
      pending,
    );
    expect(started.pendingLaunch).toBe(false);
    expect(started.pendingLaunchId).toBeNull();
  });

  it("pauses after ten quiet minutes even if stuck in thinking/speaking or with unresolved work", () => {
    const listening = run([
      { type: "status", status: "listening", mode: "handsfree" },
      {
        type: "work",
        work: {
          taskId: "long-job",
          turnId: 1,
          environmentId: "env-1",
          threadId: "thread-1",
          runId: "run-1",
          revision: 1,
          status: "running",
          summary: "Still running.",
        },
      },
    ]);
    const later = listening.lastActivityAt + VOICE_IDLE_END_MS;
    expect(voiceRuntimeIdle(listening, later - 1)).toBe(false);
    expect(voiceRuntimeIdle(listening, later)).toBe(true);
    // Stuck in thinking or speaking past 10 quiet minutes no longer evades the idle guard.
    expect(voiceRuntimeIdle({ ...listening, status: "thinking" }, later)).toBe(true);
    expect(voiceRuntimeIdle({ ...listening, status: "speaking" }, later)).toBe(true);
    // Already paused or closed sessions never fire again.
    expect(voiceRuntimeIdle({ ...listening, paused: true }, later)).toBe(false);
    expect(voiceRuntimeIdle(VOICE_RUNTIME_CLOSED, later)).toBe(false);

    // Idle warning sets flag and clears on next speech.
    const warned = run([{ type: "idle-warning" }], listening);
    expect(warned.idleWarning).toBe(true);
    expect(run([{ type: "vad", speech: true }], warned).idleWarning).toBe(false);
  });

  it("End forgets the session", () => {
    expect(closeVoiceRuntime()).toBe(VOICE_RUNTIME_CLOSED);
  });
});
