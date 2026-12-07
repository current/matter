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
  setVoiceModeOpen,
  speechSections,
  submitQuickBriefing,
  submitVoiceAssistantUtterance,
} from "./voiceAssistantStore";
import { playMatterAudioCue } from "../speech/matterAudioCues";
import {
  registerVoiceThreadRelay,
  voiceThreadRelay,
  type VoiceRelayOutcome,
  type VoiceRelayProgress,
  type VoiceThreadRelay,
} from "./voiceThreadRelay";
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
      },
      stop: vi.fn(),
      isSpeaking: () => false,
    }),
  });
}

function relay(overrides: Partial<VoiceThreadRelay> = {}): VoiceThreadRelay {
  return {
    name: "Rex",
    blocked: null,
    voice: null,
    voiceNote: null,
    apiConfig: null,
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

async function settle() {
  for (let i = 0; i < 50; i += 1) await Promise.resolve();
}

function approval(threadId: string, requestId: string) {
  return {
    environmentId: "env-1",
    threadId,
    threadTitle: threadId,
    requestId,
    requestKind: "command" as const,
    title: "Bash",
    detail: null,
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

  it("new words replace the wait on the last answer, which then stays unspoken", async () => {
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
    expect(first.signal()?.aborted).toBe(true);
    first.answer();
    second.answer();
    await settle();
    expect(spoken.map((request) => request.text)).toEqual(["New answer."]);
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

  it("speaks the answer to words sent before an approval, after the approval", async () => {
    const spoken: VoiceSpeakRequest[] = [];
    const executeClientAction = vi.fn();
    connect({
      spoken,
      executeClientAction,
      workspace: context({ pendingApprovals: [approval("bot-thread", "req-bot")] }),
    });
    const bot = replying({ kind: "reply", text: "Deployed." });
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay(bot)));
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    await submitVoiceAssistantUtterance("deploy it", { modeOverride: "voice-mode" });
    bot.progress("approval");
    expect(getVoiceAssistantState().relayStatus).toBe("approval");
    submitQuickBriefing(approvalBriefing, {
      environmentId: "env-1",
      threadId: "bot-thread",
      requestId: "req-bot",
    });
    await settle();
    await submitVoiceAssistantUtterance("approve", { modeOverride: "voice-mode" });
    expect(executeClientAction).toHaveBeenCalledWith(
      expect.objectContaining({ type: "respond-approval", requestId: "req-bot" }),
    );
    expect(bot.signal()?.aborted).toBe(false);
    bot.progress("working");
    bot.answer();
    await settle();
    expect(spoken.at(-1)?.text).toBe("Deployed.");
  });

  it("answers by voice only the approval a briefing read out, in the bot's own chat", async () => {
    const executeClientAction = vi.fn();
    connect({
      spoken: [],
      executeClientAction,
      workspace: context({
        pendingApprovals: [approval("someone-else", "req-1"), approval("bot-thread", "req-2")],
      }),
    });
    const bot = replying({ kind: "reply", text: null });
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay(bot)));
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    // Nothing was read out yet: "yes" goes to the bot as words.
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

  it("drops finished-run briefings while talking to a bot", () => {
    connect({ spoken: [] });
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay()));
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    submitQuickBriefing(
      {
        kind: "completed",
        threadTitle: "Rex",
        projectTitle: null,
        detail: null,
        latestAssistantMessage: "Done.",
      },
      { environmentId: "env-1", threadId: "bot-thread", requestId: null },
    );
    expect(getVoiceAssistantState().pendingBriefingCount).toBe(0);
  });

  it("says once that the bot is still working, then where a late answer lands", async () => {
    vi.useFakeTimers();
    try {
      const spoken: VoiceSpeakRequest[] = [];
      connect({ spoken });
      const bot = replying({ kind: "timeout" });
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

  it("never answers an approval that wasn't read out to the end", async () => {
    updateVoiceAssistantSettings({ ttsProvider: "off" });
    const spoken: VoiceSpeakRequest[] = [];
    const executeClientAction = vi.fn();
    connect({
      spoken,
      executeClientAction,
      workspace: context({ pendingApprovals: [approval("bot-thread", "req-bot")] }),
    });
    const bot = replying({ kind: "reply", text: null });
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay(bot)));
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    await submitVoiceAssistantUtterance("deploy it", { modeOverride: "voice-mode" });
    bot.progress("approval");
    submitQuickBriefing(approvalBriefing, {
      environmentId: "env-1",
      threadId: "bot-thread",
      requestId: "req-bot",
    });
    await settle();
    expect(getVoiceAssistantState().approvalHeard).toBe(false);
    // "Approve" neither answers the unheard request nor lands in the bot's chat as words.
    await submitVoiceAssistantUtterance("approve", { modeOverride: "voice-mode" });
    expect(executeClientAction).not.toHaveBeenCalled();
    expect(bot.send).toHaveBeenCalledTimes(1);
    expect(bot.signal()?.aborted).toBe(false);
    expect(getVoiceAssistantState().recentTurns.at(-1)?.text).toBe(
      "Approve or deny it in the chat.",
    );
  });

  it("says the decision failed instead of Approved when the host refuses it", async () => {
    const spoken: VoiceSpeakRequest[] = [];
    connect({
      spoken,
      executeClientAction: () => {
        throw new Error("Could not send the decision.");
      },
      workspace: context({ pendingApprovals: [approval("bot-thread", "req-bot")] }),
    });
    const bot = replying({ kind: "reply", text: null });
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay(bot)));
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    await submitVoiceAssistantUtterance("deploy it", { modeOverride: "voice-mode" });
    bot.progress("approval");
    submitQuickBriefing(approvalBriefing, {
      environmentId: "env-1",
      threadId: "bot-thread",
      requestId: "req-bot",
    });
    await settle();
    await submitVoiceAssistantUtterance("approve", { modeOverride: "voice-mode" });
    expect(spoken.map((request) => request.text)).not.toContain("Approved.");
    expect(getVoiceAssistantState().error).toBe("Could not send the decision.");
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
          return new Promise<void>((resolve) => {
            finish = resolve;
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

  it("keeps the working update for after something else is said over its moment", async () => {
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
            if (!holding) return Promise.resolve();
            return new Promise<void>((resolve) => {
              finish = resolve;
            });
          },
          stop: vi.fn(),
          isSpeaking: () => false,
        }),
      });
      const bot = replying({ kind: "reply", text: null });
      cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay(bot)));
      openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
      await submitVoiceAssistantUtterance("run the tests", { modeOverride: "voice-mode" });
      await vi.advanceTimersByTimeAsync(RELAY_UPDATE_MS - 1000);
      holding = true;
      submitQuickBriefing(
        { ...approvalBriefing, kind: "question" as const },
        { environmentId: "env-1", threadId: "bot-thread", requestId: null },
      );
      await vi.advanceTimersByTimeAsync(2000);
      expect(spoken.map((request) => request.text)).not.toContain("Still working on it.");
      holding = false;
      finish();
      await vi.advanceTimersByTimeAsync(2000);
      expect(spoken.at(-1)?.text).toBe("Still working on it.");
    } finally {
      vi.useRealTimers();
    }
  });

  it("drops words heard before End, even when Talk opens on another bot", async () => {
    let transcribed: (text: string) => void = () => {};
    let utterance: (pcm: Float32Array, rate: 16000) => void = () => {};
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
    utterance(new Float32Array(16000), 16000);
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
    const settings = { ...DEFAULT_VOICE_ASSISTANT_SETTINGS, elevenlabsVoice: "VoiceModeVoice" };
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
