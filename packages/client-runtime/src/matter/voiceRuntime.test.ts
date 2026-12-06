import { describe, expect, it } from "vite-plus/test";

import {
  closeVoiceRuntime,
  muteVoiceRuntime,
  openVoiceRuntime,
  reduceVoiceRuntime,
  settleVoiceAnswer,
  VOICE_IDLE_END_MS,
  VOICE_RUNTIME_CLOSED,
  voiceRuntimeIdle,
  voiceRuntimeSessionInput,
  type VoiceRuntimeEvent,
  type VoiceRuntimeState,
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

  it("mute drops words still being heard and ignores later ones", () => {
    const hearing = run([{ type: "transcript", text: "half a sen", final: false }]);
    const muted = muteVoiceRuntime(hearing, true);
    expect(muted.liveTranscript).toBe("");
    expect(
      reduceVoiceRuntime(muted, { type: "transcript", text: "tence", final: true }, 5).turns,
    ).toEqual([]);
  });

  it("a call pauses the session and says when it may resume", () => {
    const paused = run([
      { type: "status", status: "listening", mode: "handsfree" },
      { type: "status", status: "idle", mode: null, reason: "interrupted" },
      { type: "system", kind: "interrupted" },
    ]);
    expect(paused).toMatchObject({ paused: true, pausedBy: "interruption", resumable: false });
    expect(run([{ type: "system", kind: "resumable" }], paused).resumable).toBe(true);
    expect(openVoiceRuntime(paused, 9).paused).toBe(false);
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
        text: "Starting a Claude thread to fix it. Say stop to cancel.",
        deadlineAt: 5_000,
        outcome: null,
      },
    ]);
    expect(voiceRuntimeSessionInput(pending)).toMatchObject({
      pendingLaunch: true,
      statusLabel: "Starting a Claude thread to fix it. Say stop to cancel.",
    });
    const started = run(
      [{ type: "confirm", text: "", deadlineAt: 5_000, outcome: "started" }],
      pending,
    );
    expect(started.pendingLaunch).toBe(false);
  });

  it("ends itself after ten quiet minutes, never while paused or answering", () => {
    const listening = run([{ type: "status", status: "listening", mode: "handsfree" }]);
    const later = listening.lastActivityAt + VOICE_IDLE_END_MS;
    expect(voiceRuntimeIdle(listening, later - 1)).toBe(false);
    expect(voiceRuntimeIdle(listening, later)).toBe(true);
    expect(voiceRuntimeIdle({ ...listening, status: "speaking" }, later)).toBe(false);
    expect(voiceRuntimeIdle({ ...listening, paused: true }, later)).toBe(false);
  });

  it("End forgets the session", () => {
    expect(closeVoiceRuntime()).toBe(VOICE_RUNTIME_CLOSED);
  });
});
