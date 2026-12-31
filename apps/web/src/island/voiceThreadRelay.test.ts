import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { DEFAULT_ISLAND_SETTINGS } from "../../../../matter/island/types";
import type {
  VoiceSpeakRequest,
  VoiceWorkspaceContext,
} from "../../../../matter/voice-assistant/types";
import { updateIslandSettings, updateVoiceAssistantSettings } from "./islandSettingsStore";
import {
  bargeInVoiceAssistant,
  buildRelaySpeakOptions,
  getVoiceAssistantState,
  openThreadVoiceMode,
  registerHostBridge,
  resetVoiceAssistantStoreForTests,
  RELAY_UPDATE_MS,
  talkWaitingRequest,
  setVoiceModeOpen,
  speechSections,
  submitQuickBriefing,
  submitVoiceAssistantUtterance,
  toggleVoiceAssistantHandsFree,
  toggleVoiceAssistantMute,
} from "./voiceAssistantStore";
import * as talkReply from "../components/bots/matter/matterBotTalkReply";
import { voiceChatRelay } from "./voiceChatRelay";
import * as nativeRuntime from "./voiceNativeRuntime";
import { playMatterAudioCue } from "../speech/matterAudioCues";
import type { VoicePlayback } from "./voiceModeAudio";
import {
  registerVoiceThreadRelay,
  voiceThreadRelay,
  type VoiceRelayOutcome,
  type VoiceRelayProgress,
  type VoiceRelayRequest,
  type VoiceThreadRelay,
} from "./voiceThreadRelay";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { MatterVoiceChatResult } from "@t3tools/contracts/matterVoice";
import { DEFAULT_VOICE_ASSISTANT_SETTINGS } from "../../../../matter/voice-assistant/types";

vi.mock("../speech/matterAudioCues", () => ({ playMatterAudioCue: vi.fn() }));

const BOT_THREAD = { environmentId: "env-1", threadId: "bot-thread", title: "Rex" };

function context(overrides: Partial<VoiceWorkspaceContext> = {}): VoiceWorkspaceContext {
  return {
    activeEnvironmentId: "env-1",
    activeThreadId: "bot-thread",
    activeRoute: null,
    mainWindowFocused: true,
    composerFocused: false,
    projects: [],
    threads: [],
    pendingApprovals: [],
    pendingQuestions: [],
    ...overrides,
  };
}

function connect(input: {
  readonly spoken: VoiceSpeakRequest[];
  readonly fetchImpl?: typeof fetch;
  readonly workspace?: VoiceWorkspaceContext;
  readonly executeClientAction?: () => void;
}) {
  registerHostBridge({
    getWorkspaceContext: () => input.workspace ?? context(),
    executeClientAction: input.executeClientAction ?? vi.fn(),
    transcribePcm: async () => "",
    getApiBaseUrlAndHeaders: () => ({ baseUrl: "http://localhost:3773" }),
    fetchImpl: input.fetchImpl ?? (vi.fn() as unknown as typeof fetch),
    createTtsPlayer: () => ({
      speak: async (request) => {
        input.spoken.push(request);
        return "ended";
      },
      stop: vi.fn(),
      isSpeaking: () => false,
    }),
  });
}

/** A host's refusal for a request it could not name. */
const REFUSED = { kind: "approval", id: null, asker: null } as const;

function relay(overrides: Partial<VoiceThreadRelay> = {}): VoiceThreadRelay {
  return {
    name: "Rex",
    blocked: null,
    voice: null,
    voiceNote: null,
    apiConfig: null,
    waiting: () => null,
    waitingIds: () => [],
    watchWaiting: () => () => {},
    openChat: () => {},
    send: async () => ({ outcome: Promise.resolve(null) }),
    ...overrides,
  };
}

/** A bot that answers when told to, and reports progress on cue. */
function replying(outcome: VoiceRelayOutcome) {
  let resolveOutcome: (value: VoiceRelayOutcome | null) => void = () => {};
  let onProgress: (progress: VoiceRelayProgress) => void = () => {};
  let signal: AbortSignal | null = null;
  const send = vi.fn(
    async (
      _text: string,
      options: { signal: AbortSignal; onProgress: (progress: VoiceRelayProgress) => void },
    ) => {
      signal = options.signal;
      onProgress = options.onProgress;
      return {
        outcome: new Promise<VoiceRelayOutcome | null>((resolve) => {
          resolveOutcome = resolve;
          options.signal.addEventListener("abort", () => resolve(null));
        }),
      };
    },
  );
  return {
    send,
    answer: () => resolveOutcome(outcome),
    progress: (progress: VoiceRelayProgress) => onProgress(progress),
    signal: () => signal,
  };
}

/** The bot's chat's live requests, its subagents' included; `set` changes them and tells Talk. */
type ShownRequest = Pick<VoiceRelayRequest, "kind" | "id"> & Partial<VoiceRelayRequest>;
function liveRequests(initial: ShownRequest | null = null) {
  const full = (request: ShownRequest | null): VoiceRelayRequest | null =>
    request && { asker: null, ...request };
  let now = full(initial);
  const listeners = new Set<() => void>();
  return {
    waiting: () => now,
    waitingIds: () => (now?.id ? [now.id] : []),
    watchWaiting: (onChange: () => void) => {
      listeners.add(onChange);
      return () => {
        listeners.delete(onChange);
      };
    },
    set: (next: ShownRequest | null) => {
      now = full(next);
      for (const listener of listeners) listener();
    },
  };
}

/** The bot's chat starts waiting on `req-bot`, as it does once a message set it to work. */
function raiseApproval(workspace: VoiceWorkspaceContext) {
  Object.assign(workspace, { pendingApprovals: [approval("bot-thread", "req-bot")] });
}

async function settle() {
  for (let i = 0; i < 50; i += 1) await Promise.resolve();
}

function approval(threadId: string, requestId: string, detail: string | null = "Run the deploy") {
  return {
    environmentId: "env-1",
    threadId,
    threadTitle: threadId,
    requestId,
    requestKind: "command" as const,
    title: "Bash",
    detail,
    reason: null,
  };
}

const approvalBriefing = {
  kind: "approval" as const,
  threadTitle: "Rex",
  projectTitle: null,
  detail: "Run the deploy",
  latestAssistantMessage: null,
};

describe("voice thread relay (a bot's Talk)", () => {
  const cleanups: Array<() => void> = [];
  beforeEach(() => {
    updateIslandSettings(DEFAULT_ISLAND_SETTINGS);
    resetVoiceAssistantStoreForTests();
  });
  afterEach(() => {
    vi.useRealTimers();
    for (const cleanup of cleanups.splice(0)) cleanup();
    resetVoiceAssistantStoreForTests();
  });

  it("registers per chat and unregisters only its own relay", () => {
    const first = relay();
    const second = relay({ voice: "abc" });
    const unregisterFirst = registerVoiceThreadRelay("env-1", "bot-thread", first);
    const unregisterSecond = registerVoiceThreadRelay("env-1", "bot-thread", second);
    unregisterFirst();
    expect(voiceThreadRelay(BOT_THREAD)).toBe(second);
    expect(voiceThreadRelay({ environmentId: "env-1", threadId: "other" })).toBeNull();
    unregisterSecond();
    expect(voiceThreadRelay(BOT_THREAD)).toBeNull();
  });

  it("sends the words to the chat and speaks the bot's reply in the bot's voice", async () => {
    const spoken: VoiceSpeakRequest[] = [];
    const fetchImpl = vi.fn();
    connect({ spoken, fetchImpl: fetchImpl as unknown as typeof fetch });
    const bot = replying({ kind: "reply", text: "Done, the build is green." });
    cleanups.push(
      registerVoiceThreadRelay("env-1", "bot-thread", relay({ voice: "VoiceA1", ...bot })),
    );
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });

    await submitVoiceAssistantUtterance("how is the build", { modeOverride: "voice-mode" });
    expect(bot.send).toHaveBeenCalledWith("how is the build", expect.anything());
    expect(getVoiceAssistantState().relayStatus).toBe("working");
    bot.answer();
    await settle();

    // The voice assistant's own /turn never runs.
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(spoken).toHaveLength(1);
    expect(spoken[0]).toMatchObject({
      text: "Done, the build is green.",
      provider: "elevenlabs",
      voice: "VoiceA1",
    });
    const turns = getVoiceAssistantState().recentTurns;
    expect(turns.map((turn) => [turn.role, turn.relayed])).toEqual([
      ["user", true],
      ["assistant", true],
    ]);
    expect(getVoiceAssistantState().liveTranscript).toBe("");
    expect(getVoiceAssistantState().relayStatus).toBeNull();
  });

  it("stays quiet when the bot has nothing to say", async () => {
    const spoken: VoiceSpeakRequest[] = [];
    connect({ spoken });
    const bot = replying({ kind: "reply", text: null });
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay(bot)));
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    await submitVoiceAssistantUtterance("hello", { modeOverride: "voice-mode" });
    bot.answer();
    await settle();
    expect(spoken).toEqual([]);
    expect(getVoiceAssistantState().phase).toBe("idle");
  });

  it("speaks both jobs in completion order when a follow-up finishes first", async () => {
    const spoken: VoiceSpeakRequest[] = [];
    connect({ spoken });
    const first = replying({ kind: "reply", text: "Old answer." });
    const second = replying({ kind: "reply", text: "New answer." });
    const send = vi.fn(first.send);
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay({ send })));
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    await submitVoiceAssistantUtterance("start the deploy", { modeOverride: "voice-mode" });
    expect(getVoiceAssistantState().phase).toBe("thinking");
    send.mockImplementation(second.send);
    await submitVoiceAssistantUtterance("actually wait", { modeOverride: "voice-mode" });
    expect(first.signal()?.aborted).toBe(false);
    second.answer();
    first.answer();
    await settle();
    await settle();
    expect(spoken.map((request) => request.text)).toEqual(["New answer.", "Old answer."]);
  });

  it("skips already queued narration on interruption and waits for quiet on new answers", async () => {
    vi.useFakeTimers();
    const spoken: VoiceSpeakRequest[] = [];
    const hand = handMic({ spoken });
    const bot = replying({ kind: "reply", text: "Deployed." });
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay(bot)));
    openThreadVoiceMode(BOT_THREAD);
    await settle();
    await submitVoiceAssistantUtterance("start the deploy", { modeOverride: "voice-mode" });
    hand.mic.onSpeechStart();
    bot.answer();
    await settle();
    expect(spoken).toEqual([]);
    bargeInVoiceAssistant();
    hand.mic.onSpeechEnd?.();
    await vi.advanceTimersByTimeAsync(500);
    expect(spoken).toEqual([]);
    await submitVoiceAssistantUtterance("try again", { modeOverride: "voice-mode" });
    hand.mic.onSpeechStart();
    bot.answer();
    await vi.advanceTimersByTimeAsync(1000);
    expect(spoken).toEqual([]);
    hand.mic.onSpeechEnd?.();
    await vi.advanceTimersByTimeAsync(300);
    expect(spoken).toEqual([]);
    await vi.advanceTimersByTimeAsync(100);
    expect(spoken.map((request) => request.text)).toEqual(["Deployed."]);
  });

  it("holds one capture lease across an asynchronous desktop reservation", async () => {
    const acquire = Promise.withResolvers<boolean>();
    const command = vi.fn(() => acquire.promise);
    const native = vi
      .spyOn(nativeRuntime, "nativeVoiceRuntime")
      .mockReturnValue({ command, onEvent: () => () => {} });
    const request = vi.fn(
      async (_name: string, _options: unknown, run: (lock: object) => Promise<void>) => run({}),
    );
    vi.stubGlobal("window", {});
    vi.stubGlobal("navigator", { locks: { request } });
    try {
      handMic({ spoken: [] });
      cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay()));
      openThreadVoiceMode(BOT_THREAD);
      await settle();
      expect(command).toHaveBeenCalledWith(expect.objectContaining({ type: "browser-acquire" }));
      openThreadVoiceMode(BOT_THREAD);
      await settle();
      expect(request).toHaveBeenCalledOnce();
      expect(command).toHaveBeenCalledOnce();
      acquire.resolve(true);
      await settle();
      expect(getVoiceAssistantState().handsFreeActive).toBe(true);
      setVoiceModeOpen(false);
      expect(command).toHaveBeenLastCalledWith(
        expect.objectContaining({ type: "browser-release" }),
      );
    } finally {
      native.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("stays paused when a second start was waiting for the microphone", async () => {
    // Held for as long as the microphone is, as the browser's lock is.
    let held: Promise<unknown> | undefined;
    const request = async (_name: string, _options: unknown, run: (lock: object) => unknown) => {
      await Promise.resolve();
      held = Promise.resolve(run({}));
      return held;
    };
    vi.stubGlobal("window", {});
    vi.stubGlobal("navigator", { locks: { request } });
    try {
      handMic({ spoken: [] });
      cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay()));
      openThreadVoiceMode(BOT_THREAD);
      openThreadVoiceMode(BOT_THREAD);
      await settle();
      expect(getVoiceAssistantState().handsFreeActive).toBe(true);
      toggleVoiceAssistantHandsFree();
      await held;
      await settle();
      expect(getVoiceAssistantState()).toMatchObject({ handsFreeActive: false, paused: true });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([
    ["global-voice", "End Global Voice Mode first."],
    ["other-window", "Voice Mode is active in another window."],
    ["dictation", "Finish dictation before starting Voice Mode."],
  ])("explains %s contention when reserving the browser mic", async (reason, error) => {
    const native = vi
      .spyOn(nativeRuntime, "nativeVoiceRuntime")
      .mockReturnValue({ command: async () => ({ reason }), onEvent: () => () => {} });
    try {
      handMic({ spoken: [] });
      cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay()));
      openThreadVoiceMode(BOT_THREAD);
      await settle();
      expect(getVoiceAssistantState()).toMatchObject({
        handsFreeActive: false,
        phase: "error",
        error,
      });
    } finally {
      native.mockRestore();
    }
  });

  it("keeps waiting through an interruption of what it says meanwhile", async () => {
    connect({ spoken: [] });
    const bot = replying({ kind: "reply", text: "Done." });
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay(bot)));
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    await submitVoiceAssistantUtterance("start the deploy", { modeOverride: "voice-mode" });
    bargeInVoiceAssistant();
    expect(bot.signal()?.aborted).toBe(false);
    expect(getVoiceAssistantState().phase).toBe("thinking");
  });

  it("speaks the answer to words sent before an approval, once it was decided on its card", async () => {
    const spoken: VoiceSpeakRequest[] = [];
    const fetchImpl = vi.fn();
    const workspace = context();
    connect({ spoken, workspace, fetchImpl: fetchImpl as unknown as typeof fetch });
    const bot = replying({ kind: "reply", text: "Deployed." });
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay(bot)));
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    await submitVoiceAssistantUtterance("deploy it", { modeOverride: "voice-mode" });
    raiseApproval(workspace);
    bot.progress("approval");
    expect(getVoiceAssistantState().relayStatus).toBe("approval");
    await settle();
    // One line, said for the bot without asking the voice server to word it.
    expect(spoken.at(-1)?.text).toBe("Rex needs your OK on the card.");
    expect(fetchImpl).not.toHaveBeenCalled();
    // Approved on its card.
    Object.assign(workspace, { pendingApprovals: [] });
    bot.progress("working");
    bot.answer();
    await settle();
    expect(spoken.at(-1)?.text).toBe("Deployed.");
  });

  it("never briefs another chat's approval or answers one by voice", async () => {
    const executeClientAction = vi.fn();
    connect({
      spoken: [],
      executeClientAction,
      workspace: context({ pendingApprovals: [approval("someone-else", "req-1")] }),
    });
    const bot = replying({ kind: "reply", text: null });
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay(bot)));
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    // The bot's chat waits on nothing: "yes" goes to the bot as words.
    await submitVoiceAssistantUtterance("yes", { modeOverride: "voice-mode" });
    expect(bot.send).toHaveBeenCalledWith("yes", expect.anything());
    expect(executeClientAction).not.toHaveBeenCalled();
    // Another chat's approval is never briefed during Talk.
    submitQuickBriefing(approvalBriefing, {
      environmentId: "env-1",
      threadId: "someone-else",
      requestId: "req-1",
    });
    expect(getVoiceAssistantState().pendingBriefingCount).toBe(0);
    await settle();
    await submitVoiceAssistantUtterance("approve", { modeOverride: "voice-mode" });
    expect(executeClientAction).not.toHaveBeenCalled();
  });

  it("drops finished- and failed-run briefings while talking to a bot", () => {
    connect({ spoken: [] });
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay()));
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    // A failed run's briefing would quote the previous answer over Talk's own "stopped" line.
    for (const kind of ["completed", "failed", "limited"] as const) {
      submitQuickBriefing(
        {
          kind,
          threadTitle: "Rex",
          projectTitle: null,
          detail: null,
          latestAssistantMessage: "Created the requested probe file.",
        },
        { environmentId: "env-1", threadId: "bot-thread", requestId: null },
      );
    }
    expect(getVoiceAssistantState().pendingBriefingCount).toBe(0);
  });

  it("says once that the bot is still working, then where a late answer lands", async () => {
    vi.useFakeTimers();
    try {
      const spoken: VoiceSpeakRequest[] = [];
      connect({ spoken });
      const bot = replying({ kind: "timeout", settled: new Promise<void>(() => {}) });
      cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay(bot)));
      openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
      await submitVoiceAssistantUtterance("run the tests", { modeOverride: "voice-mode" });
      await vi.advanceTimersByTimeAsync(RELAY_UPDATE_MS - 100);
      expect(spoken).toEqual([]);
      await vi.advanceTimersByTimeAsync(200);
      expect(spoken.map((request) => request.text)).toEqual(["Still working on it."]);
      await vi.advanceTimersByTimeAsync(RELAY_UPDATE_MS * 3);
      expect(spoken).toHaveLength(1);
      bot.answer();
      await vi.advanceTimersByTimeAsync(0);
      expect(spoken.at(-1)?.text).toBe("Still working. Rex's answer will appear in the chat.");
    } finally {
      vi.useRealTimers();
    }
  });

  it("decides no request by voice and keeps the words out of the bot's chat", async () => {
    const spoken: VoiceSpeakRequest[] = [];
    const executeClientAction = vi.fn();
    const workspace = context();
    connect({ spoken, executeClientAction, workspace });
    const bot = replying({ kind: "reply", text: null });
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay(bot)));
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    await submitVoiceAssistantUtterance("deploy it", { modeOverride: "voice-mode" });
    raiseApproval(workspace);
    bot.progress("approval");
    await settle();
    // Sent by voice, words would queue behind the request instead of declining it.
    for (const words of ["approve", "Approve it.", "deny", "yes", "always allow", "how long"]) {
      await submitVoiceAssistantUtterance(words, { modeOverride: "voice-mode" });
      expect(spoken.at(-1)?.text).toBe("Rex needs your OK on the card.");
    }
    expect(executeClientAction).not.toHaveBeenCalled();
    expect(bot.send).toHaveBeenCalledTimes(1);
    expect(bot.signal()?.aborted).toBe(false);
  });

  /** A bridge whose microphone and transcripts the test drives by hand. */
  function handMic(input: { spoken: VoiceSpeakRequest[]; workspace?: VoiceWorkspaceContext }) {
    const hand: {
      mic: {
        onSpeechStart: () => void;
        onSpeechEnd?: () => void;
        onUtterance: (pcm: Float32Array, rate: 16000, startedAt: number) => void;
      };
      transcribed: Array<(text: string) => void>;
    } = { mic: { onSpeechStart: () => {}, onUtterance: () => {} }, transcribed: [] };
    registerHostBridge({
      getWorkspaceContext: () => input.workspace ?? context(),
      executeClientAction: vi.fn(),
      transcribePcm: () => new Promise<string>((resolve) => hand.transcribed.push(resolve)),
      getApiBaseUrlAndHeaders: () => ({ baseUrl: "http://localhost:3773" }),
      fetchImpl: vi.fn() as unknown as typeof fetch,
      canTranscribe: () => true,
      createTtsPlayer: () => ({
        speak: async (request) => {
          input.spoken.push(request);
          return "ended";
        },
        stop: vi.fn(),
        isSpeaking: () => false,
      }),
      createVadCapture: (options) => {
        hand.mic = options;
        let active = false;
        return {
          start: async () => {
            active = true;
          },
          stop: () => {
            active = false;
          },
          setMuted: vi.fn(),
          setSpeakingDuck: vi.fn(),
          isActive: () => active,
        };
      },
    });
    return hand;
  }
  const clip = () => new Float32Array(16000).fill(0.3, 3200);

  it("drops words still being transcribed when you mute", async () => {
    const hand = handMic({ spoken: [] });
    const bot = replying({ kind: "reply", text: null });
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay(bot)));
    openThreadVoiceMode(BOT_THREAD);
    await settle();
    // Words are said, and Mute is clicked before their text comes back.
    hand.mic.onSpeechStart();
    hand.mic.onUtterance(clip(), 16000, 0);
    toggleVoiceAssistantMute();
    hand.transcribed[0]!("delete the branch");
    await settle();
    // Unmuting before the text is back doesn't let those words through either.
    toggleVoiceAssistantMute();
    hand.mic.onSpeechStart();
    hand.mic.onUtterance(clip(), 16000, 0);
    toggleVoiceAssistantMute();
    toggleVoiceAssistantMute();
    hand.transcribed[1]!("delete the branch");
    await settle();
    expect(bot.send).not.toHaveBeenCalled();
  });

  it("keeps words from the bot while its chat shows a request Talk never heard of", async () => {
    const spoken: VoiceSpeakRequest[] = [];
    connect({ spoken });
    const bot = replying({ kind: "reply", text: null });
    // The card was already up when Talk started: nothing Talk sent raised it.
    cleanups.push(
      registerVoiceThreadRelay(
        "env-1",
        "bot-thread",
        relay({ ...bot, ...liveRequests({ kind: "question", id: "ask-1" }) }),
      ),
    );
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    await settle();
    await submitVoiceAssistantUtterance("production", { modeOverride: "voice-mode" });
    await settle();
    expect(bot.send).not.toHaveBeenCalled();
    // Said when Talk opened, and once more for the words said to it.
    expect(spoken.map((request) => request.text)).toEqual([
      "Rex asked you something. Answer on its card.",
      "Rex asked you something. Answer on its card.",
    ]);
    // The words stay in the chat, marked unsent, rather than vanish.
    expect(getVoiceAssistantState().recentTurns.find((turn) => turn.role === "user")).toMatchObject(
      {
        role: "user",
        text: "production",
        unsent: true,
      },
    );
  });

  it("says a card already waiting when Talk opens", async () => {
    const spoken: VoiceSpeakRequest[] = [];
    handMic({ spoken });
    cleanups.push(
      registerVoiceThreadRelay(
        "env-1",
        "bot-thread",
        relay(liveRequests({ kind: "approval", id: "req-bot" })),
      ),
    );
    openThreadVoiceMode(BOT_THREAD);
    await settle();
    expect(spoken.map((request) => request.text)).toEqual(["Rex needs your OK on the card."]);
  });

  it("says nothing of a request answered on its card before its line's turn came", async () => {
    const spoken: VoiceSpeakRequest[] = [];
    const hand = handMic({ spoken });
    const requests = liveRequests();
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay(requests)));
    openThreadVoiceMode(BOT_THREAD);
    await settle();
    // The approval comes in while you speak, and is answered on its card before you stop.
    hand.mic.onSpeechStart();
    requests.set({ kind: "approval", id: "req-bot" });
    requests.set(null);
    hand.mic.onUtterance(clip(), 16000, 0);
    hand.transcribed[0]!("");
    await settle();
    expect(spoken).toEqual([]);
  });

  it("says the line for a card that comes in mid-session even with spoken briefings off", async () => {
    updateVoiceAssistantSettings({ proactiveBriefings: false, announceApprovals: false });
    const spoken: VoiceSpeakRequest[] = [];
    handMic({ spoken });
    const requests = liveRequests();
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay(requests)));
    openThreadVoiceMode(BOT_THREAD);
    await settle();
    requests.set({ kind: "question", id: null });
    await settle();
    // The request loading its id is the same request, so its line isn't said again.
    requests.set({ kind: "question", id: "ask-1" });
    await settle();
    expect(spoken.map((request) => request.text)).toEqual([
      "Rex asked you something. Answer on its card.",
    ]);
    expect(getVoiceAssistantState().relayWaiting).toBe("question");
  });

  it("says only the newest request's line when one replaces another before its turn", async () => {
    const spoken: VoiceSpeakRequest[] = [];
    const hand = handMic({ spoken });
    const requests = liveRequests();
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay(requests)));
    openThreadVoiceMode(BOT_THREAD);
    await settle();
    // While you speak, a question comes and goes, then a subagent asks for an approval.
    hand.mic.onSpeechStart();
    requests.set({ kind: "question", id: "ask-1" });
    requests.set({ kind: "approval", id: "req-child" });
    hand.mic.onUtterance(clip(), 16000, 0);
    hand.transcribed[0]!("");
    await settle();
    expect(spoken.map((request) => request.text)).toEqual(["Rex needs your OK on the card."]);
  });

  it("says an approval's line once, though it is back on top after a newer one is answered", async () => {
    const spoken: VoiceSpeakRequest[] = [];
    handMic({ spoken });
    const requests = liveRequests();
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay(requests)));
    openThreadVoiceMode(BOT_THREAD);
    await settle();
    requests.set({ kind: "approval", id: "req-bot" });
    await settle();
    requests.set({ kind: "question", id: "ask-child" });
    await settle();
    // The subagent's question is answered; the bot's approval, said already, still waits.
    requests.set({ kind: "approval", id: "req-bot" });
    await settle();
    expect(spoken.map((request) => request.text)).toEqual([
      "Rex needs your OK on the card.",
      "Rex asked you something. Answer on its card.",
    ]);
  });

  it("keeps refused words as Not sent, though more were said before the refusal came", async () => {
    connect({ spoken: [] });
    let refuseFirst: () => void = () => {};
    const send = vi
      .fn<VoiceThreadRelay["send"]>()
      .mockImplementationOnce(
        () => new Promise((resolve) => (refuseFirst = () => resolve({ refused: REFUSED }))),
      )
      .mockImplementationOnce(async () => ({ refused: REFUSED }));
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay({ send })));
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    // On a slow connection, the second words are said before the first ones' refusal is back.
    const first = submitVoiceAssistantUtterance("deploy it", { modeOverride: "voice-mode" });
    await settle();
    await submitVoiceAssistantUtterance("now", { modeOverride: "voice-mode" });
    refuseFirst();
    await first;
    await settle();
    const unsent = getVoiceAssistantState().recentTurns.filter((turn) => turn.unsent);
    expect(unsent.map((turn) => turn.text).toSorted()).toEqual(["deploy it", "now"]);
  });

  it("keeps words the bot's host never got, and the session with them", async () => {
    connect({ spoken: [] });
    const send = vi.fn(async () => Promise.reject(new TypeError("Failed to fetch")));
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay({ send })));
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    await submitVoiceAssistantUtterance("deploy it", { modeOverride: "voice-mode" });
    expect(getVoiceAssistantState()).toMatchObject({
      relayStatus: null,
      recentTurns: [{ text: "deploy it", unsent: true }],
    });
    expect(getVoiceAssistantState().error).not.toContain("fetch");
  });

  it("keeps the words and says where to answer when the bot's host refuses them", async () => {
    const spoken: VoiceSpeakRequest[] = [];
    connect({ spoken });
    const requests = liveRequests();
    // The host knows of a subagent's question this client has yet to hear of.
    const send = vi.fn(async () => ({ refused: { ...REFUSED, kind: "question" as const } }));
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay({ ...requests, send })));
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    await submitVoiceAssistantUtterance("use production", { modeOverride: "voice-mode" });
    await settle();
    expect(send).toHaveBeenCalledTimes(1);
    expect(spoken.map((request) => request.text)).toEqual([
      "Rex asked you something. Answer on its card.",
    ]);
    expect(getVoiceAssistantState()).toMatchObject({ relayStatus: null, liveTranscript: "" });
    expect(getVoiceAssistantState().recentTurns.find((turn) => turn.role === "user")).toMatchObject(
      { text: "use production", unsent: true },
    );
    // The question then reaches this client: its line was said already.
    requests.set({ kind: "question", id: "ask-child" });
    await settle();
    expect(spoken).toHaveLength(1);
  });

  it("drops words begun while a card waited, when it is answered before they end", async () => {
    const hand = handMic({ spoken: [] });
    const bot = replying({ kind: "reply", text: null });
    const requests = liveRequests({ kind: "question", id: "ask-1" });
    const begun = 1_000_000;
    vi.setSystemTime(begun - 1000);
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay({ ...bot, ...requests })));
    openThreadVoiceMode(BOT_THREAD);
    await settle();
    // "Production" is said to the question, and its option is clicked before the text is back.
    vi.setSystemTime(begun + 500);
    hand.mic.onSpeechStart();
    hand.mic.onUtterance(clip(), 16000, begun);
    requests.set(null);
    hand.transcribed[0]!("production");
    await settle();
    expect(bot.send).not.toHaveBeenCalled();
    // Flux heard the turn begin only after the card was answered: its words began before.
    hand.mic.onSpeechStart();
    hand.mic.onUtterance(clip(), 16000, begun);
    hand.transcribed[1]!("production please");
    await settle();
    expect(bot.send).not.toHaveBeenCalled();
    // Words begun after it was answered go to the bot.
    hand.mic.onSpeechStart();
    hand.mic.onUtterance(clip(), 16000, begun + 1000);
    hand.transcribed[2]!("ship it");
    await settle();
    expect(bot.send).toHaveBeenCalledTimes(1);
    expect(bot.send.mock.calls[0]![0]).toBe("ship it");
  });

  it("sends words begun before a card came, though it came and went while they were heard", async () => {
    const hand = handMic({ spoken: [] });
    const bot = replying({ kind: "reply", text: null });
    const requests = liveRequests();
    const begun = 1_000_000;
    vi.setSystemTime(begun - 1000);
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay({ ...bot, ...requests })));
    openThreadVoiceMode(BOT_THREAD);
    await settle();
    hand.mic.onSpeechStart();
    hand.mic.onUtterance(clip(), 16000, begun);
    vi.setSystemTime(begun + 200);
    requests.set({ kind: "approval", id: "req-bot" });
    vi.setSystemTime(begun + 300);
    requests.set(null);
    hand.transcribed[0]!("how is the build");
    await settle();
    expect(bot.send).toHaveBeenCalledTimes(1);
  });

  it("drops words said to a card even when the bot's relay registers again meanwhile", async () => {
    const hand = handMic({ spoken: [] });
    const bot = replying({ kind: "reply", text: null });
    const requests = liveRequests({ kind: "approval", id: "req-bot" });
    const begun = 1_000_000;
    vi.setSystemTime(begun - 1000);
    const off = registerVoiceThreadRelay("env-1", "bot-thread", relay({ ...bot, ...requests }));
    openThreadVoiceMode(BOT_THREAD);
    await settle();
    hand.mic.onSpeechStart();
    hand.mic.onUtterance(clip(), 16000, begun);
    vi.setSystemTime(begun + 500);
    requests.set(null);
    // The bot's page re-renders (its voice changed) before the words' text is back.
    off();
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay({ ...bot, ...requests })));
    hand.transcribed[0]!("yes ship it");
    await settle();
    expect(bot.send).not.toHaveBeenCalled();
  });

  it("drops words only Flux heard begin, whose rough start may fall while a card was up", async () => {
    connect({ spoken: [] });
    const bot = replying({ kind: "reply", text: null });
    const requests = liveRequests({ kind: "question", id: "ask-1" });
    const begun = 1_000_000;
    vi.setSystemTime(begun - 2000);
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay({ ...bot, ...requests })));
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    await settle();
    vi.setSystemTime(begun - 1000);
    requests.set(null);
    // Flux heard a quiet "production" start at `begun`; it may have begun up to 1.5 s before.
    vi.setSystemTime(begun + 1500);
    await submitVoiceAssistantUtterance("production", {
      modeOverride: "voice-mode",
      startedAt: begun,
      earliestStart: begun - 1500,
    });
    expect(bot.send).not.toHaveBeenCalled();
  });

  it("sends a follow-up begun after the card was answered, when the microphone heard it begin", async () => {
    connect({ spoken: [] });
    const bot = replying({ kind: "reply", text: null });
    const requests = liveRequests({ kind: "question", id: "ask-1" });
    const begun = 1_000_000;
    vi.setSystemTime(begun - 2000);
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay({ ...bot, ...requests })));
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    await settle();
    vi.setSystemTime(begun - 1000);
    requests.set(null);
    // The microphone's level marked the start a second after the answer: no earlier one counts.
    vi.setSystemTime(begun + 1500);
    await submitVoiceAssistantUtterance("and then deploy it", {
      modeOverride: "voice-mode",
      startedAt: begun,
    });
    expect(bot.send).toHaveBeenCalledTimes(1);
  });

  it("says no line for a refusal about a request it saw answered meanwhile", async () => {
    const spoken: VoiceSpeakRequest[] = [];
    connect({ spoken });
    const requests = liveRequests();
    let refuse: () => void = () => {};
    const send = vi.fn<VoiceThreadRelay["send"]>(
      () =>
        new Promise((resolve) => {
          refuse = () => resolve({ refused: { kind: "approval", id: "req-1", asker: null } });
        }),
    );
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay({ ...requests, send })));
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    const said = submitVoiceAssistantUtterance("deploy it", { modeOverride: "voice-mode" });
    await settle();
    // The card shows and is answered on screen before the host's refusal is back.
    requests.set({ kind: "approval", id: "req-1" });
    await settle();
    requests.set(null);
    await settle();
    refuse();
    await said;
    await settle();
    expect(spoken).toEqual([]);
    expect(getVoiceAssistantState().relayWaiting).toBeNull();
    expect(getVoiceAssistantState().recentTurns.find((turn) => turn.role === "user")).toMatchObject(
      { text: "deploy it", unsent: true },
    );
    // A refusal for a request still waiting says its line as before.
    vi.setSystemTime(Date.now() + 5000);
    send.mockImplementationOnce(async () => ({
      refused: { kind: "approval", id: "req-2", asker: null },
    }));
    await submitVoiceAssistantUtterance("deploy it", { modeOverride: "voice-mode" });
    await settle();
    expect(spoken.map((request) => request.text)).toEqual(["Rex needs your OK on the card."]);
  });

  it("holds a linked machine's request the host told of like a card, until the host says it cleared", async () => {
    const spoken: VoiceSpeakRequest[] = [];
    connect({ spoken });
    const bot = replying({ kind: "reply", text: null });
    const requests = liveRequests();
    const far = {
      kind: "approval",
      id: "req-there",
      asker: { environmentId: "env-2", threadId: "thread-there", label: "Studio" },
    } as const;
    const send = vi
      .fn<VoiceThreadRelay["send"]>()
      // The relay holds what the host said, as this app has no card of its own for it.
      .mockImplementationOnce(async () => {
        requests.set(far);
        return { refused: far };
      })
      .mockImplementation(bot.send);
    const begun = 1_000_000;
    vi.setSystemTime(begun);
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay({ ...requests, send })));
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    await submitVoiceAssistantUtterance("deploy it", { modeOverride: "voice-mode" });
    await settle();
    expect(getVoiceAssistantState().relayWaiting).toBe("approval");
    expect(talkWaitingRequest()).toEqual(far);
    expect(spoken.map((request) => request.text)).toEqual(["Rex needs your OK on the card."]);
    // Words said while it waits stay here: the host is not asked to take them.
    vi.setSystemTime(begun + 3000);
    await submitVoiceAssistantUtterance("yes approve it", {
      modeOverride: "voice-mode",
      startedAt: begun + 2000,
    });
    await settle();
    expect(send).toHaveBeenCalledTimes(1);
    // Approved on that machine before words begun meanwhile came back: they were for the card.
    vi.setSystemTime(begun + 4000);
    requests.set(null);
    expect(getVoiceAssistantState().relayWaiting).toBeNull();
    vi.setSystemTime(begun + 5000);
    await submitVoiceAssistantUtterance("go ahead", {
      modeOverride: "voice-mode",
      startedAt: begun + 3500,
    });
    await settle();
    expect(send).toHaveBeenCalledTimes(1);
    // Words begun after it cleared go to the bot.
    vi.setSystemTime(begun + 8000);
    await submitVoiceAssistantUtterance("and then deploy", {
      modeOverride: "voice-mode",
      startedAt: begun + 7000,
    });
    expect(bot.send).toHaveBeenCalledTimes(1);
  });

  it("hears nothing of a refusal that comes back after Talk ended and opened again on the bot", async () => {
    const spoken: VoiceSpeakRequest[] = [];
    connect({ spoken });
    let refuse: () => void = () => {};
    const send = vi.fn<VoiceThreadRelay["send"]>(
      () =>
        new Promise((resolve) => {
          refuse = () => resolve({ refused: { kind: "approval", id: "req-1", asker: null } });
        }),
    );
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay({ send })));
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    const said = submitVoiceAssistantUtterance("deploy it", { modeOverride: "voice-mode" });
    await settle();
    setVoiceModeOpen(false);
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    await settle();
    // That request may be long decided: the new Talk owes no line for it.
    refuse();
    await said;
    await settle();
    expect(spoken).toEqual([]);
    expect(talkWaitingRequest()).toBeNull();
    expect(getVoiceAssistantState().relayWaiting).toBeNull();
  });

  it("says the words weren't sent when the host can't reach a machine the bot works on", async () => {
    const spoken: VoiceSpeakRequest[] = [];
    connect({ spoken });
    const send = vi.fn(async () => ({ refused: { kind: "unreachable" as const } }));
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay({ send })));
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    await submitVoiceAssistantUtterance("deploy it", { modeOverride: "voice-mode" });
    await settle();
    expect(spoken.map((request) => request.text)).toEqual([
      "Not sent. Rex has work on a machine that isn't answering. Type instead.",
    ]);
    expect(getVoiceAssistantState()).toMatchObject({
      relayNotice: "unreachable",
      relayWaiting: null,
    });
    expect(getVoiceAssistantState().recentTurns.find((turn) => turn.role === "user")).toMatchObject(
      { text: "deploy it", unsent: true },
    );
  });

  it("says a card's line once when it came while you spoke to it", async () => {
    const spoken: VoiceSpeakRequest[] = [];
    const hand = handMic({ spoken });
    const requests = liveRequests();
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay(requests)));
    openThreadVoiceMode(BOT_THREAD);
    await settle();
    hand.mic.onSpeechStart();
    requests.set({ kind: "approval", id: "req-bot" });
    hand.mic.onUtterance(clip(), 16000, 0);
    hand.transcribed[0]!("approve it");
    await settle();
    expect(spoken.map((request) => request.text)).toEqual(["Rex needs your OK on the card."]);
  });

  it("says a card's line once a sound too short for words has ended", async () => {
    const spoken: VoiceSpeakRequest[] = [];
    const hand = handMic({ spoken });
    const requests = liveRequests();
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay(requests)));
    openThreadVoiceMode(BOT_THREAD);
    await settle();
    hand.mic.onSpeechStart();
    requests.set({ kind: "approval", id: "req-bot" });
    await settle();
    expect(spoken).toEqual([]);
    hand.mic.onSpeechEnd?.();
    await settle();
    expect(spoken.map((request) => request.text)).toEqual(["Rex needs your OK on the card."]);
  });

  it("stops a card's line when the card is answered before it is heard", async () => {
    const stop = vi.fn();
    let heard: (playback: VoicePlayback) => void = () => {};
    registerHostBridge({
      getWorkspaceContext: () => context(),
      executeClientAction: vi.fn(),
      transcribePcm: async () => "",
      getApiBaseUrlAndHeaders: () => ({ baseUrl: "http://localhost:3773" }),
      fetchImpl: vi.fn() as unknown as typeof fetch,
      createTtsPlayer: () => ({
        speak: () => new Promise<VoicePlayback>((resolve) => (heard = resolve)),
        stop: () => {
          stop();
          heard("stopped");
        },
        isSpeaking: () => false,
      }),
    });
    const requests = liveRequests();
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay(requests)));
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    await settle();
    requests.set({ kind: "approval", id: "req-bot" });
    await settle();
    // Its sound is still on the way when the card is approved.
    requests.set(null);
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("still reads out a request that arrived while muted words were being transcribed", async () => {
    const spoken: VoiceSpeakRequest[] = [];
    const hand = handMic({ spoken });
    const requests = liveRequests();
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay(requests)));
    openThreadVoiceMode(BOT_THREAD);
    await settle();
    hand.mic.onSpeechStart();
    hand.mic.onUtterance(clip(), 16000, 0);
    // The request comes in while those words are transcribed; its line waits its turn.
    requests.set({ kind: "approval", id: "req-bot" });
    await settle();
    expect(spoken).toEqual([]);
    toggleVoiceAssistantMute();
    hand.transcribed[0]!("how is it going");
    await settle();
    expect(spoken.at(-1)?.text).toBe("Rex needs your OK on the card.");
  });

  it("reads out a request that arrived while you spoke, when you mute mid-sentence", async () => {
    const spoken: VoiceSpeakRequest[] = [];
    const hand = handMic({ spoken });
    const requests = liveRequests();
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay(requests)));
    openThreadVoiceMode(BOT_THREAD);
    await settle();
    hand.mic.onSpeechStart();
    requests.set({ kind: "approval", id: "req-bot" });
    await settle();
    expect(spoken).toEqual([]);
    // Muted before the sentence ends: its clip never comes, and the line must not wait on it.
    toggleVoiceAssistantMute();
    await settle();
    expect(spoken.at(-1)?.text).toBe("Rex needs your OK on the card.");
  });

  it("keeps spoken words out of the bot's chat while it waits on a question's card", async () => {
    const spoken: VoiceSpeakRequest[] = [];
    connect({ spoken });
    const bot = replying({ kind: "reply", text: null });
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay(bot)));
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    await submitVoiceAssistantUtterance("deploy it", { modeOverride: "voice-mode" });
    bot.progress("question");
    // A briefing of the same question, were spoken briefings on, adds nothing: Talk says it.
    submitQuickBriefing(
      {
        kind: "question",
        threadTitle: "Rex",
        projectTitle: null,
        detail: null,
        latestAssistantMessage: null,
        questionPrompts: ["Which environment?"],
      },
      { environmentId: "env-1", threadId: "bot-thread", requestId: "ask-1" },
    );
    await settle();
    expect(spoken).toHaveLength(1);
    // The line points at the card instead of inviting a spoken answer.
    expect(spoken.at(-1)?.text).toBe("Rex asked you something. Answer on its card.");
    expect(getVoiceAssistantState().statusLabel).toBeNull();
    await submitVoiceAssistantUtterance("production", { modeOverride: "voice-mode" });
    expect(bot.send).toHaveBeenCalledTimes(1);
    expect(spoken.at(-1)?.text).toBe("Rex asked you something. Answer on its card.");
    expect(bot.signal()?.aborted).toBe(false);
  });

  it("says a reply that is only code is in the chat, and keeps saying so on screen", async () => {
    const spoken: VoiceSpeakRequest[] = [];
    connect({ spoken });
    const bot = replying({ kind: "reply", text: "```ts\nconst answer = 42;\n```" });
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay(bot)));
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    await submitVoiceAssistantUtterance("write it", { modeOverride: "voice-mode" });
    bot.answer();
    await settle();
    expect(spoken.map((request) => request.text)).toEqual(["The code is in the chat."]);
    expect(getVoiceAssistantState().relayNotice).toBe("code");
    // The next words take the line down.
    await submitVoiceAssistantUtterance("thanks", { modeOverride: "voice-mode" });
    expect(getVoiceAssistantState().relayNotice).toBeNull();
  });

  it("reads the words around code, then says where the code is", async () => {
    const spoken: VoiceSpeakRequest[] = [];
    connect({ spoken });
    const bot = replying({ kind: "reply", text: "Here it is.\n```ts\nconst answer = 42;\n```" });
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay(bot)));
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    await submitVoiceAssistantUtterance("write it", { modeOverride: "voice-mode" });
    bot.answer();
    await settle();
    expect(spoken.map((request) => request.text)).toEqual([
      "Here it is.",
      "The code is in the chat.",
    ]);
  });

  it("keeps the timeout line up until the late answer lands", async () => {
    const spoken: VoiceSpeakRequest[] = [];
    connect({ spoken });
    let settleRun: () => void = () => {};
    const bot = replying({
      kind: "timeout",
      settled: new Promise<void>((resolve) => {
        settleRun = resolve;
      }),
    });
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay(bot)));
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    await submitVoiceAssistantUtterance("run the tests", { modeOverride: "voice-mode" });
    bot.answer();
    await settle();
    expect(spoken.at(-1)?.text).toBe("Still working. Rex's answer will appear in the chat.");
    expect(getVoiceAssistantState().relayNotice).toBe("timeout");
    expect(bot.signal()?.aborted).toBe(false);
    settleRun();
    await settle();
    expect(getVoiceAssistantState().relayNotice).toBeNull();
  });

  it("says no answer reached the chat instead of reading a progress note", async () => {
    vi.useFakeTimers();
    try {
      const spoken: VoiceSpeakRequest[] = [];
      connect({ spoken });
      const bot = replying({ kind: "missing", stopped: false });
      cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay(bot)));
      openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
      await submitVoiceAssistantUtterance("run the tests", { modeOverride: "voice-mode" });
      // The run ended and its answer is still on its way: the orb says so, and keeps thinking.
      bot.progress("answer");
      expect(getVoiceAssistantState()).toMatchObject({ relayStatus: "answer", phase: "thinking" });
      // Nothing is said of a bot at work while it isn't working.
      await vi.advanceTimersByTimeAsync(RELAY_UPDATE_MS * 2);
      expect(spoken).toEqual([]);
      bot.answer();
      await vi.advanceTimersByTimeAsync(0);
      expect(spoken.map((request) => request.text)).toEqual([
        "No answer from Rex to read out. Check the chat.",
      ]);
      expect(getVoiceAssistantState()).toMatchObject({ relayStatus: null, relayNotice: "missing" });
      // Said once, the line makes room for Listening again.
      await vi.advanceTimersByTimeAsync(6000);
      expect(getVoiceAssistantState().relayNotice).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("says a run that stopped did so before answering", async () => {
    const spoken: VoiceSpeakRequest[] = [];
    connect({ spoken });
    const bot = replying({ kind: "missing", stopped: true });
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay(bot)));
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    await submitVoiceAssistantUtterance("deploy it", { modeOverride: "voice-mode" });
    bot.answer();
    await settle();
    expect(spoken.map((request) => request.text)).toEqual([
      "Rex stopped before answering. Check the chat.",
    ]);
    expect(getVoiceAssistantState().relayNotice).toBe("stopped");
  });

  it("follows an approval the bot asked for before the send returned", async () => {
    connect({ spoken: [] });
    const send = vi.fn(
      async (
        _text: string,
        options: { signal: AbortSignal; onProgress: (progress: VoiceRelayProgress) => void },
      ) => {
        options.onProgress("approval");
        return { outcome: new Promise<VoiceRelayOutcome | null>(() => {}) };
      },
    );
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay({ send })));
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    await submitVoiceAssistantUtterance("deploy it", { modeOverride: "voice-mode" });
    expect(getVoiceAssistantState().relayStatus).toBe("approval");
  });

  it("drops a briefing queued before Talk opened on a bot", async () => {
    const spoken: VoiceSpeakRequest[] = [];
    connect({ spoken });
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay()));
    // Something is being said, so the other chat's briefing waits in the queue.
    let finish: () => void = () => {};
    registerHostBridge({
      getWorkspaceContext: () => context(),
      executeClientAction: vi.fn(),
      transcribePcm: async () => "",
      getApiBaseUrlAndHeaders: () => ({ baseUrl: "http://localhost:3773" }),
      fetchImpl: vi.fn() as unknown as typeof fetch,
      createTtsPlayer: () => ({
        speak: (request) => {
          spoken.push(request);
          return new Promise<VoicePlayback>((resolve) => {
            finish = () => resolve("ended");
          });
        },
        stop: vi.fn(),
        isSpeaking: () => false,
      }),
    });
    submitQuickBriefing(approvalBriefing, {
      environmentId: "env-1",
      threadId: "other-chat",
      requestId: "req-1",
    });
    submitQuickBriefing(approvalBriefing, {
      environmentId: "env-1",
      threadId: "other-chat",
      requestId: "req-2",
    });
    await settle();
    expect(spoken).toHaveLength(1);
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    finish();
    await settle();
    expect(spoken).toHaveLength(1);
    expect(getVoiceAssistantState().pendingBriefingCount).toBe(0);
  });

  it("holds the working update while a card waits, then counts the bot's silence anew", async () => {
    vi.useFakeTimers();
    try {
      const spoken: VoiceSpeakRequest[] = [];
      let finish: () => void = () => {};
      let holding = false;
      registerHostBridge({
        getWorkspaceContext: () => context(),
        executeClientAction: vi.fn(),
        transcribePcm: async () => "",
        getApiBaseUrlAndHeaders: () => ({ baseUrl: "http://localhost:3773" }),
        fetchImpl: vi.fn() as unknown as typeof fetch,
        createTtsPlayer: () => ({
          speak: (request) => {
            spoken.push(request);
            if (!holding) return Promise.resolve<VoicePlayback>("ended");
            return new Promise<VoicePlayback>((resolve) => {
              finish = () => resolve("ended");
            });
          },
          stop: vi.fn(),
          isSpeaking: () => false,
        }),
      });
      const bot = replying({ kind: "reply", text: null });
      const requests = liveRequests();
      cleanups.push(
        registerVoiceThreadRelay("env-1", "bot-thread", relay({ ...bot, ...requests })),
      );
      openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
      await submitVoiceAssistantUtterance("run the tests", { modeOverride: "voice-mode" });
      await vi.advanceTimersByTimeAsync(RELAY_UPDATE_MS - 1000);
      // The question waits on its card while its line is said.
      holding = true;
      requests.set({ kind: "question", id: "ask-1" });
      await vi.advanceTimersByTimeAsync(2000);
      expect(spoken.map((request) => request.text)).not.toContain("Still working on it.");
      holding = false;
      requests.set(null);
      finish();
      // Answered: the bot works on, and says so only after that much silence again.
      await vi.advanceTimersByTimeAsync(RELAY_UPDATE_MS - 100);
      expect(spoken.map((request) => request.text)).not.toContain("Still working on it.");
      await vi.advanceTimersByTimeAsync(200);
      expect(spoken.at(-1)?.text).toBe("Still working on it.");
    } finally {
      vi.useRealTimers();
    }
  });

  it("drops words heard before End, even when Talk opens on another bot", async () => {
    let transcribed: (text: string) => void = () => {};
    let utterance: (pcm: Float32Array, rate: 16000, startedAt: number) => void = () => {};
    registerHostBridge({
      getWorkspaceContext: () => context(),
      executeClientAction: vi.fn(),
      transcribePcm: () =>
        new Promise<string>((resolve) => {
          transcribed = resolve;
        }),
      getApiBaseUrlAndHeaders: () => ({ baseUrl: "http://localhost:3773" }),
      canTranscribe: () => true,
      createVadCapture: (options) => {
        utterance = options.onUtterance;
        let active = false;
        return {
          start: async () => {
            active = true;
          },
          stop: () => {
            active = false;
          },
          setMuted: vi.fn(),
          setSpeakingDuck: vi.fn(),
          isActive: () => active,
        };
      },
    });
    const rex = relay({ send: vi.fn(async () => ({ outcome: Promise.resolve(null) })) });
    const ada = relay({
      name: "Ada",
      send: vi.fn(async () => ({ outcome: Promise.resolve(null) })),
    });
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", rex));
    cleanups.push(registerVoiceThreadRelay("env-1", "ada-thread", ada));
    openThreadVoiceMode(BOT_THREAD);
    await settle();
    expect(getVoiceAssistantState().handsFreeActive).toBe(true);
    utterance(new Float32Array(16000), 16000, 0);
    setVoiceModeOpen(false);
    openThreadVoiceMode({ environmentId: "env-1", threadId: "ada-thread", title: "Ada" });
    await settle();
    expect(getVoiceAssistantState().handsFreeActive).toBe(true);
    transcribed("tell Rex to deploy");
    await settle();
    expect(ada.send).not.toHaveBeenCalled();
    expect(rex.send).not.toHaveBeenCalled();
  });

  it("won't start Talk with a paused bot from any button, but ends one that runs", () => {
    connect({ spoken: [] });
    cleanups.push(
      registerVoiceThreadRelay("env-1", "bot-thread", relay({ blocked: "Rex is paused." })),
    );
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    expect(getVoiceAssistantState().sessionOpen).toBe(false);
  });

  it("shows Connecting until the microphone is live, and only then cues that it's ready", async () => {
    let open: () => void = () => {};
    let active = false;
    registerHostBridge({
      getWorkspaceContext: () => context(),
      executeClientAction: vi.fn(),
      transcribePcm: async () => "",
      getApiBaseUrlAndHeaders: () => ({ baseUrl: "http://primary" }),
      canTranscribe: () => true,
      createFluxCapture: () => ({
        start: () =>
          new Promise<void>((resolve) => {
            open = () => {
              active = true;
              resolve();
            };
          }),
        stop: vi.fn(),
        setMuted: vi.fn(),
        setSpeakingDuck: vi.fn(),
        isActive: () => active,
      }),
    });
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay()));
    vi.mocked(playMatterAudioCue).mockClear();
    openThreadVoiceMode(BOT_THREAD);
    await settle();
    expect(getVoiceAssistantState().connecting).toBe(true);
    expect(playMatterAudioCue).not.toHaveBeenCalledWith("voice-mode-open");
    open();
    await settle();
    expect(getVoiceAssistantState().connecting).toBe(false);
    expect(playMatterAudioCue).toHaveBeenCalledWith("voice-mode-open");
  });

  it("says Connecting after Unmute until the reopened stream hears again", async () => {
    let reopened: () => void = () => {};
    let active = false;
    let reopen = false;
    registerHostBridge({
      getWorkspaceContext: () => context(),
      executeClientAction: vi.fn(),
      transcribePcm: async () => "",
      getApiBaseUrlAndHeaders: () => ({ baseUrl: "http://primary" }),
      canTranscribe: () => true,
      createFluxCapture: () => ({
        start: async () => {
          active = true;
        },
        stop: vi.fn(),
        // Mute closes an open stream; Unmute opens a new one, which takes a moment.
        setMuted: (muted: boolean) => {
          if (muted) {
            if (active) reopen = true;
            active = false;
            return;
          }
          if (!reopen) return;
          reopen = false;
          return new Promise<void>((resolve) => {
            reopened = () => {
              active = true;
              resolve();
            };
          });
        },
        setSpeakingDuck: vi.fn(),
        isActive: () => active,
      }),
    });
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay()));
    openThreadVoiceMode(BOT_THREAD);
    await settle();
    expect(getVoiceAssistantState().connecting).toBe(false);
    toggleVoiceAssistantMute();
    toggleVoiceAssistantMute();
    expect(getVoiceAssistantState()).toMatchObject({ muted: false, connecting: true });
    reopened();
    await settle();
    expect(getVoiceAssistantState().connecting).toBe(false);
    // Muted again while it reopens: the stream opens all the same, and Unmute finds it live.
    toggleVoiceAssistantMute();
    toggleVoiceAssistantMute();
    toggleVoiceAssistantMute();
    reopened();
    await settle();
    toggleVoiceAssistantMute();
    expect(getVoiceAssistantState()).toMatchObject({ muted: false, connecting: false });
  });

  it("asks to set up voice input when nothing can transcribe", async () => {
    registerHostBridge({
      getWorkspaceContext: () => context(),
      executeClientAction: vi.fn(),
      transcribePcm: async () => "",
      getApiBaseUrlAndHeaders: () => ({ baseUrl: "http://primary" }),
      canTranscribe: () => false,
    });
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay()));
    openThreadVoiceMode(BOT_THREAD);
    await settle();
    expect(getVoiceAssistantState()).toMatchObject({
      sessionOpen: true,
      voiceInputMissing: true,
      handsFreeActive: false,
      connecting: false,
    });
  });

  it("splits a long answer into sections that end on sentences", () => {
    const sentence = "This sentence is exactly fifty characters long ok. ";
    const { sections, more } = speechSections(sentence.repeat(10), 120, 3);
    expect(sections).toHaveLength(3);
    expect(more).toBe(true);
    for (const section of sections) {
      expect(section.length).toBeLessThanOrEqual(120);
      expect(section.endsWith(".")).toBe(true);
    }
    expect(speechSections("Short. ```code block``` Done.")).toEqual({
      sections: ["Short. Done."],
      more: false,
      code: true,
    });
    expect(speechSections("Short. Done.").code).toBe(false);
    // A fence still open at the end is code too, not words to read.
    expect(speechSections("Here:\n```ts\nconst a = 1;")).toEqual({
      sections: ["Here:"],
      more: false,
      code: true,
    });
    const word = "word ".repeat(60);
    expect(speechSections(word, 100).sections.every((section) => section.length <= 100)).toBe(true);
    // A reply with no spaces at all is still cut to size, and says the rest is in the chat.
    const unbroken = speechSections("x".repeat(1500), 100, 4);
    expect(unbroken.sections.every((section) => section.length <= 100)).toBe(true);
    expect(unbroken.more).toBe(true);
  });

  it("reads a long answer in sections, then points to the chat for the rest", async () => {
    const spoken: VoiceSpeakRequest[] = [];
    connect({ spoken });
    const long = "One fine sentence here. ".repeat(300);
    const bot = replying({ kind: "reply", text: long });
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay(bot)));
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    await submitVoiceAssistantUtterance("tell me everything", { modeOverride: "voice-mode" });
    bot.answer();
    await settle();
    expect(spoken.length).toBe(5);
    expect(spoken.slice(0, 4).every((request) => request.text.length <= 1000)).toBe(true);
    expect(spoken.at(-1)?.text).toBe("The rest is in the chat.");
  });

  it("speaks through the bot's host", async () => {
    const configs: unknown[] = [];
    registerHostBridge({
      getWorkspaceContext: () => context(),
      executeClientAction: vi.fn(),
      transcribePcm: async () => "",
      getApiBaseUrlAndHeaders: () => ({ baseUrl: "http://primary" }),
      createTtsPlayer: (options) => ({
        speak: async () => {
          configs.push(await options.getApiConfig());
          return "ended";
        },
        stop: vi.fn(),
        isSpeaking: () => false,
      }),
    });
    const bot = replying({ kind: "reply", text: "Hi." });
    cleanups.push(
      registerVoiceThreadRelay(
        "env-1",
        "bot-thread",
        relay({ ...bot, apiConfig: { baseUrl: "http://bot-host" } }),
      ),
    );
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    await submitVoiceAssistantUtterance("hi", { modeOverride: "voice-mode" });
    bot.answer();
    await settle();
    expect(configs).toEqual([{ baseUrl: "http://bot-host" }]);
  });

  it("speaks in the bot's voice through ElevenLabs, or Voice Mode's own voice without one", () => {
    updateVoiceAssistantSettings({ ttsProvider: "auto", elevenlabsVoice: "VoiceModeVoice" });
    const settings = {
      ...DEFAULT_VOICE_ASSISTANT_SETTINGS,
      ttsProvider: "auto" as const,
      elevenlabsVoice: "VoiceModeVoice",
    };
    expect(buildRelaySpeakOptions(settings, "BotVoice")).toMatchObject({
      provider: "elevenlabs",
      voice: "BotVoice",
    });
    expect(buildRelaySpeakOptions(settings, null)).toMatchObject({ provider: "auto" });
    expect(buildRelaySpeakOptions({ ...settings, ttsProvider: "off" }, "BotVoice")).toMatchObject({
      provider: "off",
    });
  });
});

describe("voice in an agent chat", () => {
  const LEAD = "Can you tell the Matter lead thread that I'm not a fan of the new duo?";
  const scope = { environmentId: "env-1", threadId: "lead", title: "Matter lead" };
  const ref = {
    environmentId: EnvironmentId.make(scope.environmentId),
    threadId: ThreadId.make(scope.threadId),
  };
  let off = () => {};

  /** An agent chat whose machine answers each send as `answer` says; else the words join one run. */
  function openChat(answer?: (text: string, launch: boolean) => MatterVoiceChatResult | undefined) {
    const spoken: VoiceSpeakRequest[] = [];
    const sent: string[] = [];
    const runEnds: Array<(outcome: VoiceRelayOutcome) => void> = [];
    vi.spyOn(talkReply, "readBotTalkRunId").mockReturnValue("run-1" as never);
    vi.spyOn(talkReply, "waitForBotTalkReply").mockImplementation(
      () => new Promise((resolve) => runEnds.push(resolve)),
    );
    connect({ spoken, workspace: context({ activeThreadId: "lead" }) });
    off = registerVoiceThreadRelay(
      "env-1",
      "lead",
      voiceChatRelay(
        ref,
        async ({ text, launch }) => {
          sent.push(launch ? `launch: ${text}` : text);
          return (
            answer?.(text, launch === true) ?? {
              outcome: "sent",
              messageId: `message-${sent.length}`,
            }
          );
        },
        () => {},
      ),
    );
    openThreadVoiceMode(scope, { autoStartHandsFree: false });
    const say = async (text: string) => {
      const turn = submitVoiceAssistantUtterance(text, { modeOverride: "voice-mode" });
      await settle();
      return turn;
    };
    return { sent, spoken: () => spoken.map((request) => request.text), runEnds, say };
  }

  beforeEach(() => {
    updateIslandSettings(DEFAULT_ISLAND_SETTINGS);
    resetVoiceAssistantStoreForTests();
  });
  afterEach(() => {
    off();
    vi.useRealTimers();
    vi.restoreAllMocks();
    resetVoiceAssistantStoreForTests();
  });

  it("sends every turn as it was said, and speaks the run's one reply once", async () => {
    const chat = openChat();
    const turns = [LEAD, "Yes.", "Post it there.", "It's the thread I opened you from."];
    for (const text of turns) await chat.say(text);
    expect(chat.sent).toEqual(turns);
    expect(chat.spoken()).toEqual([]);
    for (const end of chat.runEnds) end({ kind: "reply", text: "I'll put the old layout back." });
    await settle();
    expect(chat.spoken()).toEqual(["I'll put the old layout back."]);
    // The chat's own messages show them, so Voice Mode adds none.
    const { recentTurns, sendingWords } = getVoiceAssistantState();
    expect(recentTurns.every((turn) => turn.relayed && !turn.unsent)).toBe(true);
    expect(sendingWords ?? null).toBeNull();
  });

  it("keeps words that reached nobody and says why, and runs its own commands", async () => {
    const chat = openChat(() => ({ outcome: "unsent", spoken: "A request needs your attention." }));
    await chat.say("Ship it");
    expect(chat.spoken()).toEqual(["A request needs your attention."]);
    expect(getVoiceAssistantState().recentTurns[0]).toMatchObject({
      text: "Ship it",
      unsent: true,
    });
    await chat.say("Stop.");
    await chat.say("Mute.");
    expect(getVoiceAssistantState().muted).toBe(true);
    await chat.say("End voice mode");
    expect(getVoiceAssistantState().sessionOpen).toBe(false);
    expect(chat.sent).toEqual(["Ship it"]);
  });

  it("starts a thread with his own words only once nobody said stop", async () => {
    vi.useFakeTimers();
    const line = "Starting a Claude thread to fix the build. Say stop to cancel.";
    const chat = openChat((text, launch) => {
      if (launch) return { outcome: "said", spoken: "Started." };
      return text === words ? { outcome: "launch", spoken: line } : undefined;
    });
    const words = "Start a new thread to fix the build";
    void chat.say(words);
    await vi.advanceTimersByTimeAsync(500);
    expect(getVoiceAssistantState().pendingLaunch).toBe(true);
    await chat.say("Stop.");
    await vi.advanceTimersByTimeAsync(3_000);
    expect(chat.sent).toEqual([words]);
    void chat.say(words);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(chat.sent).toEqual([words, words, `launch: ${words}`]);
    expect(chat.spoken()).toEqual([line, line]);
    void chat.say(words);
    await vi.advanceTimersByTimeAsync(500);
    void chat.say("The header is still wrong.");
    await vi.advanceTimersByTimeAsync(3_000);
    expect(chat.sent.filter((text) => text.startsWith("launch"))).toHaveLength(1);
    const unsent = getVoiceAssistantState().recentTurns.filter((turn) => turn.unsent);
    expect(unsent.map((turn) => turn.text)).toEqual([words]);
  });
});
