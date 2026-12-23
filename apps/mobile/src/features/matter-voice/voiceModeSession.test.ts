import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import type {
  VoiceAssistantTurnRequest,
  VoiceAssistantTurnResponse,
  VoiceWorkspaceContext,
} from "../../../../../matter/voice-assistant/types";
import type {
  ActiveStreamingListening,
  StreamingListenOptions,
  StreamingListenResult,
} from "./fluxListening";
import type { ActiveListening, ActivePlayback, ListenResult } from "./nativeVoiceAudio";
import type { VoiceAssistantApi } from "./voiceAssistantApi";
import { VoiceModeSession, type VoiceModeAudio, type VoicePhase } from "./voiceModeSession";
import type { VoiceTurnStreamEvent } from "./voiceTurnStream";

type TurnStreamFn = (
  request: VoiceAssistantTurnRequest,
  onEvent: (event: VoiceTurnStreamEvent) => void,
  signal?: AbortSignal,
) => Promise<VoiceAssistantTurnResponse>;

/** A server from before `/turn-stream`. */
const routeMissing = Object.assign(new Error("Not found"), { status: 404, routeMissing: true });

const EMPTY_CONTEXT: VoiceWorkspaceContext = {
  activeEnvironmentId: null,
  activeThreadId: null,
  activeRoute: null,
  mainWindowFocused: true,
  composerFocused: false,
  projects: [],
  threads: [],
  pendingApprovals: [],
  pendingQuestions: [],
};

const reply = (
  overrides: Partial<VoiceAssistantTurnResponse> = {},
): VoiceAssistantTurnResponse => ({
  route: "assistant",
  spokenReply: "Sure thing.",
  displayReply: "Sure thing.",
  expectFollowUp: false,
  toolResults: [],
  clientActions: [],
  ...overrides,
});

function harness(
  options: {
    readonly turn?: () => VoiceAssistantTurnResponse;
    readonly noTts?: boolean;
    readonly turnStream?: TurnStreamFn;
  } = {},
) {
  const listens: Array<{
    resolve: (result: ListenResult) => void;
    finish: ReturnType<typeof vi.fn>;
    cancel: ReturnType<typeof vi.fn>;
  }> = [];
  const playbacks: Array<{
    finish: () => void;
    stop: ReturnType<typeof vi.fn>;
    pause: ReturnType<typeof vi.fn>;
    resume: ReturnType<typeof vi.fn>;
  }> = [];
  const turns: VoiceAssistantTurnRequest[] = [];
  const phases: VoicePhase[] = [];
  const transcripts: string[] = ["what's running", "approve it", "thanks"];

  const audio: VoiceModeAudio = {
    open: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
    listen: vi.fn(async () => {
      let resolve!: (result: ListenResult) => void;
      const result = new Promise<ListenResult>((r) => {
        resolve = r;
      });
      const entry = {
        resolve,
        finish: vi.fn(() =>
          resolve({ kind: "utterance", recording: { uri: "file:///a.m4a" }, heardSpeech: true }),
        ),
        cancel: vi.fn(() => resolve({ kind: "cancelled" })),
      };
      listens.push(entry);
      return { result, finish: entry.finish, cancel: entry.cancel } satisfies ActiveListening;
    }),
    watchForBargeIn: vi.fn(async () => async () => {}),
    play: vi.fn(async () => {
      let finish!: () => void;
      let stopNow!: () => void;
      const done = new Promise<"finished" | "stopped">((resolve) => {
        finish = () => resolve("finished");
        stopNow = () => resolve("stopped");
      });
      const entry = {
        finish,
        stop: vi.fn(() => stopNow()),
        pause: vi.fn(),
        resume: vi.fn(),
      };
      playbacks.push(entry);
      return {
        done,
        stop: entry.stop,
        pause: entry.pause,
        resume: entry.resume,
      } satisfies ActivePlayback;
    }),
    transcribe: vi.fn(async () => transcripts.shift() ?? ""),
    discardRecording: vi.fn(),
  };
  const api = {
    turn: vi.fn(async (request: VoiceAssistantTurnRequest) => {
      turns.push(request);
      return (options.turn ?? (() => reply()))();
    }),
    speak: vi.fn(async () => {
      if (options.noTts) throw new Error("no tts");
      return { bytes: new Uint8Array([1]), contentType: "audio/mpeg" };
    }),
    turnStream: vi.fn<TurnStreamFn>(async (request, onEvent, signal) => {
      if (!options.turnStream) throw routeMissing;
      turns.push(request);
      return options.turnStream(request, onEvent, signal);
    }),
  } as unknown as VoiceAssistantApi;
  const executeAction = vi.fn(async () => {});
  const session = new VoiceModeSession({
    audio,
    getApi: () => api,
    readContext: () => EMPTY_CONTEXT,
    watchWorkspace: () => () => {},
    executeAction,
    setLevel: () => {},
  });
  session.subscribe(() => phases.push(session.getSnapshot().phase));
  return { session, audio, api, listens, playbacks, turns, phases, executeAction };
}

/** A `/turn-stream` reply the test drives event by event. */
function controlledStream() {
  const calls: Array<{
    emit: (event: VoiceTurnStreamEvent) => void;
    finish: (response?: VoiceAssistantTurnResponse) => void;
    signal: AbortSignal | undefined;
  }> = [];
  const turnStream: TurnStreamFn = (_request, onEvent, signal) =>
    new Promise((resolve, reject) => {
      signal?.addEventListener("abort", () => reject(new Error("aborted")));
      calls.push({ emit: onEvent, finish: (response = reply()) => resolve(response), signal });
    });
  return { calls, turnStream };
}

const chunk = (seq: number, text: string): VoiceTurnStreamEvent => ({
  type: "audio_chunk",
  seq,
  text,
  contentType: "audio/mpeg",
  audioBase64: btoa(text),
  provider: "elevenlabs",
});

const speech: ListenResult = {
  kind: "utterance",
  recording: { uri: "file:///a.m4a" },
  heardSpeech: true,
};

describe("VoiceModeSession", () => {
  it("runs listen → transcribe → turn → speak and listens again", async () => {
    const { session, listens, playbacks, turns } = harness();
    session.start();
    await vi.waitFor(() => expect(listens).toHaveLength(1));
    expect(session.getSnapshot().phase).toBe("listening");

    listens[0]!.resolve(speech);
    await vi.waitFor(() => expect(playbacks).toHaveLength(1));
    expect(session.getSnapshot().phase).toBe("speaking");
    expect(turns[0]).toMatchObject({
      utterance: "what's running",
      mode: "voice-mode",
      history: [],
    });
    expect(session.getSnapshot().turns.map((turn) => [turn.role, turn.text])).toEqual([
      ["user", "what's running"],
      ["assistant", "Sure thing."],
    ]);

    playbacks[0]!.finish();
    await vi.waitFor(() => expect(listens).toHaveLength(2));
    expect(session.getSnapshot().phase).toBe("listening");

    listens[1]!.resolve(speech);
    await vi.waitFor(() => expect(turns).toHaveLength(2));
    expect(turns[1]!.history.map((message) => message.role)).toEqual(["user", "assistant"]);
    await session.stop();
  });

  it("applies client actions and shows tool results as badges", async () => {
    const action = {
      type: "navigate-thread",
      environmentId: "env-1",
      threadId: "t1",
    } as const;
    const { session, listens, executeAction } = harness({
      turn: () =>
        reply({
          spokenReply: "",
          toolResults: [{ tool: "open", ok: true, summary: "Opened the thread" }],
          clientActions: [action],
        }),
    });
    session.start();
    await vi.waitFor(() => expect(listens).toHaveLength(1));
    listens[0]!.resolve(speech);

    // No spoken reply means the loop goes straight back to listening.
    await vi.waitFor(() => expect(listens).toHaveLength(2));
    expect(executeAction).toHaveBeenCalledWith(action);
    expect(session.getSnapshot().turns.at(-1)?.toolBadges).toMatchObject([
      { label: "Opened the thread", ok: true },
    ]);
    await session.stop();
  });

  it("starts a spoken launch only once its line has passed without a stop", async () => {
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    const launches = [{ projectId: "p1" }];
    let line = 0;
    const { session, listens, turns, executeAction } = harness({
      turn: () =>
        line++ % 2 === 0
          ? reply({
              spokenReply: "",
              displayReply: "Starting a Claude thread. Say stop to cancel.",
              clientActions: [
                { type: "launch-thread", line: "Starting a Claude thread.", launches },
                {
                  type: "respond-approval",
                  environmentId: "env-1",
                  threadId: "t1",
                  requestId: "r1",
                  decision: "accept",
                },
              ],
            })
          : reply({ spokenReply: "", displayReply: "Started." }),
    });
    session.start();
    await vi.waitFor(() => expect(listens).toHaveLength(1));
    listens[0]!.resolve(speech);
    await vi.waitFor(() => expect(listens).toHaveLength(2));
    expect(turns).toHaveLength(1);
    expect(turns[0]).toMatchObject({ confirmLaunches: true });
    expect(executeAction).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(turns).toHaveLength(2), { timeout: 4_000 });
    expect(turns[1]).toMatchObject({ utterance: "what's running", launches });

    // The next words ("approve it") come before the second line's time is up, so it never starts.
    listens[1]!.resolve(speech);
    await vi.waitFor(() => expect(listens).toHaveLength(3));
    listens[2]!.resolve(speech);
    await vi.waitFor(() => expect(turns).toHaveLength(4));
    expect(turns[3]).toMatchObject({ utterance: "thanks" });
    await vi.advanceTimersByTimeAsync(2_500);
    expect(turns.filter((turn) => turn.launches)).toHaveLength(1);
    await session.stop();
  });

  it("tapping the orb while speaking stops playback and listens", async () => {
    const { session, listens, playbacks } = harness();
    session.start();
    await vi.waitFor(() => expect(listens).toHaveLength(1));
    listens[0]!.resolve(speech);
    await vi.waitFor(() => expect(playbacks).toHaveLength(1));

    session.tapOrb();
    expect(playbacks[0]!.stop).toHaveBeenCalled();
    await vi.waitFor(() => expect(listens).toHaveLength(2));
    await session.stop();
  });

  it("tapping the orb while hearing sends the recording now", async () => {
    const { session, listens } = harness();
    session.start();
    await vi.waitFor(() => expect(listens).toHaveLength(1));
    session.tapOrb();
    expect(listens[0]!.finish).toHaveBeenCalled();
    await session.stop();
  });

  it("pauses when the orb is tapped before anyone spoke", async () => {
    const { session, audio, listens, turns } = harness();
    session.start();
    await vi.waitFor(() => expect(listens).toHaveLength(1));
    listens[0]!.finish.mockImplementation(() =>
      listens[0]!.resolve({
        kind: "utterance",
        recording: { uri: "file:///a.m4a" },
        heardSpeech: false,
      }),
    );
    session.tapOrb();
    await vi.waitFor(() => expect(session.getSnapshot().phase).toBe("paused"));
    expect(turns).toHaveLength(0);
    expect(audio.discardRecording).toHaveBeenCalledWith({ uri: "file:///a.m4a" });

    session.tapOrb();
    await vi.waitFor(() => expect(listens).toHaveLength(2));
    await session.stop();
  });

  it("keeps the reply on screen when the server has no speech provider", async () => {
    const { session, listens, playbacks } = harness({ noTts: true });
    session.start();
    await vi.waitFor(() => expect(listens).toHaveLength(1));
    listens[0]!.resolve(speech);
    await vi.waitFor(() => expect(listens).toHaveLength(2));
    expect(playbacks).toHaveLength(0);
    expect(session.getSnapshot().turns.at(-1)?.text).toBe("Sure thing.");
    await session.stop();
  });

  it("muting stops the microphone and unmuting resumes it", async () => {
    const { session, listens } = harness();
    session.start();
    await vi.waitFor(() => expect(listens).toHaveLength(1));

    session.setMuted(true);
    expect(listens[0]!.cancel).toHaveBeenCalled();
    await vi.waitFor(() => expect(session.getSnapshot().phase).toBe("muted"));
    expect(listens).toHaveLength(1);

    session.setMuted(false);
    await vi.waitFor(() => expect(listens).toHaveLength(2));
    await session.stop();
  });

  it("sends typed text as a turn", async () => {
    const { session, listens, turns } = harness();
    session.start();
    await vi.waitFor(() => expect(listens).toHaveLength(1));

    session.sendText("  list my threads ");
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    expect(turns[0]!.utterance).toBe("list my threads");
    expect(listens[0]!.cancel).toHaveBeenCalled();
    await session.stop();
  });

  it("stays on one turn when hands-free is off", async () => {
    const { session, listens, playbacks } = harness();
    session.start();
    session.setHandsFree(false);
    await vi.waitFor(() => expect(listens).toHaveLength(1));
    listens[0]!.resolve(speech);
    await vi.waitFor(() => expect(playbacks).toHaveLength(1));
    playbacks[0]!.finish();

    await vi.waitFor(() => expect(session.getSnapshot().phase).toBe("paused"));
    expect(listens).toHaveLength(1);
    await session.stop();
  });

  it("reports a microphone failure and retries it on a tap", async () => {
    const { session, audio, listens } = harness();
    session.setHandsFree(false);
    vi.mocked(audio.open).mockRejectedValueOnce(new Error("Microphone access is turned off."));
    session.start();
    await vi.waitFor(() =>
      expect(session.getSnapshot()).toMatchObject({
        phase: "error",
        error: "Microphone access is turned off.",
      }),
    );
    expect(listens).toHaveLength(0);

    session.tapOrb();
    await vi.waitFor(() => expect(listens).toHaveLength(1));
    expect(audio.open).toHaveBeenCalledTimes(2);
    await session.stop();
  });

  it("does not listen when the screen closes while the microphone is opening", async () => {
    const { session, audio, listens } = harness();
    let grant!: () => void;
    vi.mocked(audio.open).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          grant = resolve;
        }),
    );
    session.start();
    await vi.waitFor(() => expect(audio.open).toHaveBeenCalled());
    const stopped = session.stop();
    grant();
    await stopped;
    await Promise.resolve();
    expect(audio.close).toHaveBeenCalled();
    expect(audio.listen).not.toHaveBeenCalled();
    expect(listens).toHaveLength(0);
  });

  it("does not start a reply that arrives after the turn was cancelled", async () => {
    const { session, audio, listens, playbacks } = harness();
    session.start();
    await vi.waitFor(() => expect(listens).toHaveLength(1));
    let ready!: () => void;
    vi.mocked(audio.play).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          const playback = { done: Promise.resolve("stopped" as const), stop: vi.fn() };
          playbacks.push({
            finish: () => {},
            stop: playback.stop,
            pause: vi.fn(),
            resume: vi.fn(),
          });
          ready = () => resolve(playback);
        }),
    );
    listens[0]!.resolve(speech);
    await vi.waitFor(() => expect(audio.play).toHaveBeenCalled());
    const stopped = session.stop();
    ready();
    await stopped;
    await vi.waitFor(() => expect(playbacks[0]!.stop).toHaveBeenCalled());
  });

  it("shows a failed approval answer instead of rejecting", async () => {
    const { session, executeAction } = harness();
    session.start();
    executeAction.mockRejectedValueOnce(new Error("The action didn't go through."));
    await expect(
      session.respondToApproval(
        {
          environmentId: "env-1",
          threadId: "t1",
          threadTitle: "Fix the build",
          requestId: "r1",
          requestKind: "command",
          title: "Run tests",
          detail: null,
          reason: null,
        },
        "accept",
      ),
    ).resolves.toBeUndefined();
    expect(session.getSnapshot().error).toBe("The action didn't go through.");
    await session.stop();
  });

  it("releases the audio session on stop", async () => {
    const { session, audio, listens } = harness();
    session.start();
    await vi.waitFor(() => expect(listens).toHaveLength(1));
    await session.stop();
    expect(audio.close).toHaveBeenCalled();
    expect(listens[0]!.cancel).toHaveBeenCalled();
  });

  describe("with streaming recognition", () => {
    function streamingHarness(
      options: Parameters<typeof harness>[0] & { readonly echoCancelled?: boolean } = {},
    ) {
      const base = harness(options);
      Object.assign(base.audio, { echoCancelled: options.echoCancelled ?? false });
      const streams: Array<{
        options: StreamingListenOptions;
        resolve: (result: StreamingListenResult) => void;
        finish: ReturnType<typeof vi.fn>;
      }> = [];
      base.audio.listenStreaming = vi.fn(async (_api, options: StreamingListenOptions) => {
        let resolve!: (result: StreamingListenResult) => void;
        const result = new Promise<StreamingListenResult>((r) => {
          resolve = r;
        });
        const entry = {
          options,
          resolve,
          finish: vi.fn(() => resolve({ kind: "utterance", text: "", heardSpeech: false })),
        };
        streams.push(entry);
        return {
          result,
          finish: entry.finish,
          cancel: () => resolve({ kind: "cancelled" }),
        } satisfies ActiveStreamingListening;
      });
      return { ...base, streams };
    }

    it("answers the moment Flux ends the turn, showing the words as they arrive", async () => {
      const { session, audio, streams, turns, playbacks } = streamingHarness();
      session.start();
      await vi.waitFor(() => expect(streams).toHaveLength(1));
      expect(session.getSnapshot().phase).toBe("listening");

      streams[0]!.options.onTranscript("show me");
      expect(session.getSnapshot()).toMatchObject({ phase: "hearing", liveTranscript: "show me" });
      streams[0]!.resolve({ kind: "utterance", text: "show me the build", heardSpeech: true });

      await vi.waitFor(() => expect(playbacks).toHaveLength(1));
      expect(turns[0]!.utterance).toBe("show me the build");
      expect(session.getSnapshot().liveTranscript).toBeNull();
      expect(audio.listen).not.toHaveBeenCalled();
      expect(audio.transcribe).not.toHaveBeenCalled();
      await session.stop();
    });

    it("falls back to local listening for good when the server has no Deepgram", async () => {
      const { session, audio, streams, listens, playbacks } = streamingHarness();
      session.start();
      await vi.waitFor(() => expect(streams).toHaveLength(1));
      streams[0]!.resolve({ kind: "unavailable", permanent: true });

      // The same cycle records locally instead.
      await vi.waitFor(() => expect(listens).toHaveLength(1));
      listens[0]!.resolve(speech);
      await vi.waitFor(() => expect(playbacks).toHaveLength(1));
      playbacks[0]!.finish();
      await vi.waitFor(() => expect(listens).toHaveLength(2));
      expect(audio.listenStreaming).toHaveBeenCalledTimes(1);
      await session.stop();
    });

    it("pauses when the wave is tapped before anyone spoke", async () => {
      const { session, streams, turns } = streamingHarness();
      session.start();
      await vi.waitFor(() => expect(streams).toHaveLength(1));
      session.tapOrb();
      expect(streams[0]!.finish).toHaveBeenCalled();
      await vi.waitFor(() => expect(session.getSnapshot().phase).toBe("paused"));
      expect(turns).toHaveLength(0);
      await session.stop();
    });

    describe("speech-verified barge-in over an echo-cancelled reply", () => {
      async function speakingReply() {
        const stream = controlledStream();
        const h = streamingHarness({ echoCancelled: true, turnStream: stream.turnStream });
        h.session.start();
        await vi.waitFor(() => expect(h.streams).toHaveLength(1));
        h.streams[0]!.resolve({ kind: "utterance", text: "show me the build", heardSpeech: true });
        await vi.waitFor(() => expect(stream.calls).toHaveLength(1));
        stream.calls[0]!.emit(chunk(0, "The build is green."));
        await vi.waitFor(() => expect(h.playbacks).toHaveLength(1));
        // Flux stays connected during the reply.
        await vi.waitFor(() => expect(h.streams).toHaveLength(2));
        return { ...h, stream };
      }

      it("a StartOfTurn with no words pauses, then resumes the reply where it was", async () => {
        vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
        try {
          const { session, streams, playbacks, stream } = await speakingReply();
          streams[1]!.options.onSpeechStart();
          expect(playbacks[0]!.pause).toHaveBeenCalledTimes(1);
          expect(playbacks[0]!.stop).not.toHaveBeenCalled();

          vi.advanceTimersByTime(1_000);
          expect(playbacks[0]!.resume).toHaveBeenCalledTimes(1);
          expect(playbacks[0]!.stop).not.toHaveBeenCalled();
          expect(stream.calls[0]!.signal?.aborted).toBe(false);
          expect(session.getSnapshot().phase).toBe("speaking");
          await session.stop();
        } finally {
          vi.useRealTimers();
        }
      });

      it("a single loud word that is not a command never interrupts", async () => {
        const { session, streams, playbacks } = await speakingReply();
        streams[1]!.options.onTranscript("uh");
        expect(playbacks[0]!.pause).toHaveBeenCalled();
        expect(playbacks[0]!.stop).not.toHaveBeenCalled();
        await session.stop();
      });

      it("two real words interrupt at once and the same Flux turn becomes the next question", async () => {
        const { session, audio, streams, playbacks, stream, turns } = await speakingReply();
        streams[1]!.options.onSpeechStart();
        streams[1]!.options.onTranscript("wait actually");

        expect(playbacks[0]!.stop).toHaveBeenCalled();
        // The in-flight turn stream is aborted, so no more TTS is paid for.
        expect(stream.calls[0]!.signal?.aborted).toBe(true);
        await vi.waitFor(() => expect(session.getSnapshot().phase).toBe("hearing"));
        expect(session.getSnapshot().liveTranscript).toBe("wait actually");

        streams[1]!.resolve({
          kind: "utterance",
          text: "wait actually show me the logs",
          heardSpeech: true,
        });
        await vi.waitFor(() => expect(turns).toHaveLength(2));
        expect(turns[1]!.utterance).toBe("wait actually show me the logs");
        // No new recognition was opened: the interrupting words were never lost.
        expect(audio.listenStreaming).toHaveBeenCalledTimes(2);
        await session.stop();
      });

      it("a command word like stop interrupts on its own", async () => {
        const { session, streams, playbacks } = await speakingReply();
        streams[1]!.options.onTranscript("stop");
        expect(playbacks[0]!.stop).toHaveBeenCalled();
        await session.stop();
      });

      it("keeps recognition open into the next turn when the reply ends naturally", async () => {
        const { session, audio, streams, playbacks, stream } = await speakingReply();
        stream.calls[0]!.finish();
        await vi.waitFor(() =>
          expect(session.getSnapshot().turns.at(-1)?.text).toBe("Sure thing."),
        );
        playbacks[0]!.finish();
        await vi.waitFor(() => expect(session.getSnapshot().phase).toBe("listening"));
        streams[1]!.options.onTranscript("next");
        expect(session.getSnapshot()).toMatchObject({ phase: "hearing", liveTranscript: "next" });
        expect(audio.listenStreaming).toHaveBeenCalledTimes(2);
        await session.stop();
      });
    });
  });

  describe("with /turn-stream", () => {
    it("plays sentence audio as it arrives, back to back, then listens again", async () => {
      const stream = controlledStream();
      const { session, api, listens, playbacks } = harness({ turnStream: stream.turnStream });
      session.start();
      await vi.waitFor(() => expect(listens).toHaveLength(1));
      listens[0]!.resolve(speech);
      await vi.waitFor(() => expect(stream.calls).toHaveLength(1));

      stream.calls[0]!.emit({ type: "text_delta", text: "First. " });
      stream.calls[0]!.emit(chunk(0, "First."));
      // The first sentence plays before the reply finished streaming.
      await vi.waitFor(() => expect(playbacks).toHaveLength(1));
      expect(session.getSnapshot().phase).toBe("speaking");
      stream.calls[0]!.emit(chunk(1, "Second."));
      stream.calls[0]!.finish(reply({ spokenReply: "First. Second.", displayReply: "Two" }));
      await vi.waitFor(() => expect(session.getSnapshot().turns.at(-1)?.text).toBe("Two"));
      expect(playbacks).toHaveLength(1);

      playbacks[0]!.finish();
      await vi.waitFor(() => expect(playbacks).toHaveLength(2));
      playbacks[1]!.finish();
      await vi.waitFor(() => expect(listens).toHaveLength(2));
      expect(api.speak).not.toHaveBeenCalled();
      expect(api.turn).not.toHaveBeenCalled();
      await session.stop();
    });

    it("applies client actions from tool_result once, before the reply audio", async () => {
      const stream = controlledStream();
      const action = { type: "focus-window" } as const;
      const { session, listens, executeAction } = harness({ turnStream: stream.turnStream });
      session.start();
      await vi.waitFor(() => expect(listens).toHaveLength(1));
      listens[0]!.resolve(speech);
      await vi.waitFor(() => expect(stream.calls).toHaveLength(1));
      stream.calls[0]!.emit({
        type: "tool_result",
        toolCalls: [{ tool: "focus", ok: true, summary: "Focused" }],
        actions: [action],
      });
      await vi.waitFor(() => expect(executeAction).toHaveBeenCalledWith(action));
      stream.calls[0]!.finish(
        reply({
          spokenReply: "",
          toolResults: [{ tool: "focus", ok: true, summary: "Focused" }],
          clientActions: [action],
        }),
      );
      await vi.waitFor(() => expect(listens).toHaveLength(2));
      expect(executeAction).toHaveBeenCalledTimes(1);
      expect(session.getSnapshot().turns.at(-1)?.toolBadges).toMatchObject([
        { label: "Focused", ok: true },
      ]);
      await session.stop();
    });

    it("tapping during a streamed reply stops playback and aborts the stream", async () => {
      const stream = controlledStream();
      const { session, listens, playbacks } = harness({ turnStream: stream.turnStream });
      session.start();
      await vi.waitFor(() => expect(listens).toHaveLength(1));
      listens[0]!.resolve(speech);
      await vi.waitFor(() => expect(stream.calls).toHaveLength(1));
      stream.calls[0]!.emit({ type: "text_delta", text: "A long answer" });
      stream.calls[0]!.emit(chunk(0, "A long answer."));
      await vi.waitFor(() => expect(playbacks).toHaveLength(1));

      session.tapOrb();
      expect(playbacks[0]!.stop).toHaveBeenCalled();
      expect(stream.calls[0]!.signal?.aborted).toBe(true);
      await vi.waitFor(() => expect(listens).toHaveLength(2));
      // The part that was heard stays in the history.
      expect(session.getSnapshot().turns.at(-1)).toMatchObject({
        role: "assistant",
        text: "A long answer",
      });
      await session.stop();
    });

    it("falls back to /turn plus /speak on an older server and remembers it", async () => {
      const { session, api, listens, playbacks, turns } = harness();
      session.start();
      await vi.waitFor(() => expect(listens).toHaveLength(1));
      listens[0]!.resolve(speech);
      await vi.waitFor(() => expect(playbacks).toHaveLength(1));
      playbacks[0]!.finish();
      await vi.waitFor(() => expect(listens).toHaveLength(2));
      listens[1]!.resolve(speech);
      await vi.waitFor(() => expect(turns).toHaveLength(2));
      expect(api.turnStream).toHaveBeenCalledTimes(1);
      expect(api.turn).toHaveBeenCalledTimes(2);
      await session.stop();
    });
  });
});
