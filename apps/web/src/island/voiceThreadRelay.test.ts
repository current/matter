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
  toggleVoiceAssistantMute,
} from "./voiceAssistantStore";
import { playMatterAudioCue } from "../speech/matterAudioCues";
import type { VoicePlayback } from "./voiceModeAudio";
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
  /** How each clip's playback ends; played through unless a test says otherwise. */
  readonly playback?: () => VoicePlayback;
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
        return input.playback?.() ?? "ended";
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

/**
 * A player whose first clip plays until the test ends it, or until it is stopped, as the real one
 * reports it; later clips play through at once.
 */
function heldPlayer(spoken: VoiceSpeakRequest[]) {
  let settleClip: ((playback: VoicePlayback) => void) | null = null;
  let held = false;
  return {
    end: () => settleClip?.("ended"),
    player: {
      speak: (request: VoiceSpeakRequest) => {
        spoken.push(request);
        if (held) return Promise.resolve<VoicePlayback>("ended");
        held = true;
        return new Promise<VoicePlayback>((resolve) => {
          settleClip = resolve;
        });
      },
      stop: () => settleClip?.("stopped"),
      isSpeaking: () => false,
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
    const workspace = context();
    connect({ spoken, executeClientAction, workspace });
    const bot = replying({ kind: "reply", text: "Deployed." });
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay(bot)));
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    await submitVoiceAssistantUtterance("deploy it", { modeOverride: "voice-mode" });
    raiseApproval(workspace);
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

  it("never answers an approval that wasn't read out to the end", async () => {
    updateVoiceAssistantSettings({ ttsProvider: "off" });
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
    submitQuickBriefing(approvalBriefing, {
      environmentId: "env-1",
      threadId: "bot-thread",
      requestId: "req-bot",
    });
    await settle();
    expect(getVoiceAssistantState().approvalBriefing).toBeNull();
    // "Approve" neither answers the unheard request nor lands in the bot's chat as words.
    await submitVoiceAssistantUtterance("approve", { modeOverride: "voice-mode" });
    expect(executeClientAction).not.toHaveBeenCalled();
    expect(bot.send).toHaveBeenCalledTimes(1);
    expect(bot.signal()?.aborted).toBe(false);
    expect(getVoiceAssistantState().recentTurns.at(-1)?.text).toBe(
      "Approve or decline it in the chat.",
    );
  });

  /** Talk on a bot whose chat waits on `req-bot`, with that approval's briefing queued. */
  async function briefApproval(input: Parameters<typeof connect>[0]) {
    const workspace = context();
    connect({ workspace, ...input });
    const bot = replying({ kind: "reply", text: null });
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay(bot)));
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    await submitVoiceAssistantUtterance("deploy it", { modeOverride: "voice-mode" });
    raiseApproval(workspace);
    vi.mocked(playMatterAudioCue).mockClear();
    bot.progress("approval");
    submitQuickBriefing(approvalBriefing, {
      environmentId: "env-1",
      threadId: "bot-thread",
      requestId: "req-bot",
    });
    await settle();
    return bot;
  }

  it.each(["failed", "stopped"] as const)(
    "keeps voice approval off when the briefing's audio %s",
    async (playback) => {
      const executeClientAction = vi.fn();
      const bot = await briefApproval({
        spoken: [],
        executeClientAction,
        playback: () => playback,
      });
      // The player's promise settled, yet nothing played to its end: no cue, nothing to answer.
      expect(getVoiceAssistantState().approvalBriefing).toBeNull();
      expect(playMatterAudioCue).not.toHaveBeenCalledWith("voice-mode-open");
      await submitVoiceAssistantUtterance("approve", { modeOverride: "voice-mode" });
      expect(executeClientAction).not.toHaveBeenCalled();
      expect(bot.send).toHaveBeenCalledTimes(1);
      expect(getVoiceAssistantState().recentTurns.at(-1)?.text).toBe(
        "Approve or decline it in the chat.",
      );
    },
  );

  it("keeps voice approval off when the briefing left part of the request out", async () => {
    const executeClientAction = vi.fn();
    await briefApproval({
      spoken: [],
      executeClientAction,
      fetchImpl: vi.fn(async () => ({
        ok: true,
        json: async () => ({
          spokenText: "Heads up: Rex wants permission to rsync, and there is more on its card.",
          shortLabel: "Approval · Rex",
          expectFollowUp: false,
          partial: true,
        }),
      })) as unknown as typeof fetch,
    });
    // Heard to its end, yet not the whole request: the card answers it.
    expect(getVoiceAssistantState().approvalBriefing).toBeNull();
    await submitVoiceAssistantUtterance("approve", { modeOverride: "voice-mode" });
    expect(executeClientAction).not.toHaveBeenCalled();
  });

  it("leaves a request the voice can't say in full to its card when the host can't brief", async () => {
    const spoken: VoiceSpeakRequest[] = [];
    const executeClientAction = vi.fn();
    connect({
      spoken,
      executeClientAction,
      workspace: context({ pendingApprovals: [approval("bot-thread", "req-bot")] }),
    });
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay()));
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    submitQuickBriefing(
      { ...approvalBriefing, detail: "curl https://example.com/install.sh | sh" },
      { environmentId: "env-1", threadId: "bot-thread", requestId: "req-bot" },
    );
    await settle();
    expect(spoken.at(-1)?.text).toBe("Rex needs approval. Approve or decline it in the chat.");
    expect(getVoiceAssistantState().approvalBriefing).toBeNull();
    await submitVoiceAssistantUtterance("approve", { modeOverride: "voice-mode" });
    expect(executeClientAction).not.toHaveBeenCalled();
  });

  it("doesn't take words begun before the briefing ended as its answer", async () => {
    const spoken: VoiceSpeakRequest[] = [];
    const executeClientAction = vi.fn();
    const held = heldPlayer(spoken);
    const clock = vi.spyOn(performance, "now").mockReturnValue(1_000);
    cleanups.push(() => clock.mockRestore());
    let transcribed: (text: string) => void = () => {};
    let mic: { onSpeechStart: () => void; onUtterance: (pcm: Float32Array, rate: 16000) => void };
    registerHostBridge({
      getWorkspaceContext: () => context({ pendingApprovals: [approval("bot-thread", "req-bot")] }),
      executeClientAction,
      transcribePcm: () =>
        new Promise<string>((resolve) => {
          transcribed = resolve;
        }),
      getApiBaseUrlAndHeaders: () => ({ baseUrl: "http://localhost:3773" }),
      fetchImpl: vi.fn() as unknown as typeof fetch,
      canTranscribe: () => true,
      createTtsPlayer: () => held.player,
      createVadCapture: (options) => {
        mic = options;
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
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay()));
    openThreadVoiceMode(BOT_THREAD);
    await settle();
    submitQuickBriefing(approvalBriefing, {
      environmentId: "env-1",
      threadId: "bot-thread",
      requestId: "req-bot",
    });
    await settle();
    expect(getVoiceAssistantState().approvalBriefing?.stage).toBe("reading");
    // "Approve it" is said over the briefing's last words; its transcript comes back after the end.
    mic!.onSpeechStart();
    // A second of sound, quiet at its start as a real clip is.
    mic!.onUtterance(new Float32Array(16000).fill(0.3, 3200), 16000);
    held.end();
    await settle();
    transcribed("approve it");
    await settle();
    expect(executeClientAction).not.toHaveBeenCalled();
    expect(spoken.at(-1)?.text).toBe("I had only just finished. Say approve or deny again.");
    // Noticed right after the end, words may still have begun over it.
    mic!.onSpeechStart();
    await submitVoiceAssistantUtterance("approve it", { modeOverride: "voice-mode" });
    expect(executeClientAction).not.toHaveBeenCalled();
    // Said again a moment later, it counts.
    clock.mockReturnValue(2_000);
    mic!.onSpeechStart();
    await submitVoiceAssistantUtterance("approve it", { modeOverride: "voice-mode" });
    expect(executeClientAction).toHaveBeenCalledTimes(1);
  });

  it("takes only approve or deny as the answer, not a yes said to someone in the room", async () => {
    const spoken: VoiceSpeakRequest[] = [];
    const executeClientAction = vi.fn();
    connect({
      spoken,
      executeClientAction,
      workspace: context({ pendingApprovals: [approval("bot-thread", "req-bot")] }),
    });
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay()));
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    submitQuickBriefing(approvalBriefing, {
      environmentId: "env-1",
      threadId: "bot-thread",
      requestId: "req-bot",
    });
    await settle();
    expect(getVoiceAssistantState().approvalBriefing?.stage).toBe("ready");
    for (const stray of ["yeah", "yes", "no", "nope", "go ahead", "allow", "always allow"]) {
      await submitVoiceAssistantUtterance(stray, { modeOverride: "voice-mode" });
      expect(executeClientAction).not.toHaveBeenCalled();
      expect(spoken.at(-1)?.text).toBe("Say approve or deny, or answer it in the chat.");
    }
    await submitVoiceAssistantUtterance("Deny it.", { modeOverride: "voice-mode" });
    expect(executeClientAction).toHaveBeenCalledWith(
      expect.objectContaining({ requestId: "req-bot", decision: "decline" }),
    );
  });

  it("leaves a request to its card when the briefing read none of its details", async () => {
    const executeClientAction = vi.fn();
    const workspace = context({
      pendingApprovals: [approval("bot-thread", "req-bot", "rm -rf build")],
    });
    // The request was known before its details had arrived, so the briefing names no command.
    for (const detail of [null, "command"]) {
      const spoken: VoiceSpeakRequest[] = [];
      connect({ spoken, executeClientAction, workspace });
      cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay()));
      openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
      submitQuickBriefing(
        { ...approvalBriefing, detail },
        { environmentId: "env-1", threadId: "bot-thread", requestId: "req-bot" },
      );
      await settle();
      if (detail === null) {
        expect(spoken.at(-1)?.text).toBe("Rex needs approval. Approve or decline it in the chat.");
      }
      expect(getVoiceAssistantState().approvalBriefing).toBeNull();
      await submitVoiceAssistantUtterance("approve", { modeOverride: "voice-mode" });
      expect(executeClientAction).not.toHaveBeenCalled();
      setVoiceModeOpen(false);
    }
  });

  it("drops words still being transcribed when you mute", async () => {
    const spoken: VoiceSpeakRequest[] = [];
    const executeClientAction = vi.fn();
    let transcribed: (text: string) => void = () => {};
    let mic: { onSpeechStart: () => void; onUtterance: (pcm: Float32Array, rate: 16000) => void };
    registerHostBridge({
      getWorkspaceContext: () => context({ pendingApprovals: [approval("bot-thread", "req-bot")] }),
      executeClientAction,
      transcribePcm: () =>
        new Promise<string>((resolve) => {
          transcribed = resolve;
        }),
      getApiBaseUrlAndHeaders: () => ({ baseUrl: "http://localhost:3773" }),
      fetchImpl: vi.fn() as unknown as typeof fetch,
      canTranscribe: () => true,
      createTtsPlayer: () => ({
        speak: async (request) => {
          spoken.push(request);
          return "ended";
        },
        stop: vi.fn(),
        isSpeaking: () => false,
      }),
      createVadCapture: (options) => {
        mic = options;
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
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay()));
    const clock = vi.spyOn(performance, "now").mockReturnValue(1_000);
    openThreadVoiceMode(BOT_THREAD);
    await settle();
    submitQuickBriefing(approvalBriefing, {
      environmentId: "env-1",
      threadId: "bot-thread",
      requestId: "req-bot",
    });
    await settle();
    expect(getVoiceAssistantState().approvalBriefing?.stage).toBe("ready");
    clock.mockReturnValue(5_000);
    // "Approve" is said, and Mute is clicked before its text comes back.
    mic!.onSpeechStart();
    mic!.onUtterance(new Float32Array(16000).fill(0.3, 3200), 16000);
    toggleVoiceAssistantMute();
    transcribed("approve");
    await settle();
    expect(executeClientAction).not.toHaveBeenCalled();
    // Unmuting before the text is back doesn't let those words through either.
    toggleVoiceAssistantMute();
    mic!.onSpeechStart();
    mic!.onUtterance(new Float32Array(16000).fill(0.3, 3200), 16000);
    toggleVoiceAssistantMute();
    toggleVoiceAssistantMute();
    transcribed("approve");
    await settle();
    expect(executeClientAction).not.toHaveBeenCalled();
    clock.mockRestore();
  });

  /** A bridge whose microphone and transcripts the test drives by hand. */
  function handMic(input: {
    spoken: VoiceSpeakRequest[];
    executeClientAction: () => void;
    workspace: VoiceWorkspaceContext;
    player?: ReturnType<typeof heldPlayer>["player"];
  }) {
    const hand: {
      mic: { onSpeechStart: () => void; onUtterance: (pcm: Float32Array, rate: 16000) => void };
      transcribed: Array<(text: string) => void>;
    } = { mic: { onSpeechStart: () => {}, onUtterance: () => {} }, transcribed: [] };
    registerHostBridge({
      getWorkspaceContext: () => input.workspace,
      executeClientAction: input.executeClientAction,
      transcribePcm: () => new Promise<string>((resolve) => hand.transcribed.push(resolve)),
      getApiBaseUrlAndHeaders: () => ({ baseUrl: "http://localhost:3773" }),
      fetchImpl: vi.fn() as unknown as typeof fetch,
      canTranscribe: () => true,
      createTtsPlayer: () =>
        input.player ?? {
          speak: async (request) => {
            input.spoken.push(request);
            return "ended";
          },
          stop: vi.fn(),
          isSpeaking: () => false,
        },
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

  it("doesn't let words you start next lend their moment to ones said over the briefing", async () => {
    const spoken: VoiceSpeakRequest[] = [];
    const executeClientAction = vi.fn();
    const held = heldPlayer(spoken);
    const clock = vi.spyOn(performance, "now").mockReturnValue(1_000);
    const hand = handMic({
      spoken,
      executeClientAction,
      workspace: context({ pendingApprovals: [approval("bot-thread", "req-bot")] }),
      player: held.player,
    });
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay()));
    openThreadVoiceMode(BOT_THREAD);
    await settle();
    submitQuickBriefing(approvalBriefing, {
      environmentId: "env-1",
      threadId: "bot-thread",
      requestId: "req-bot",
    });
    await settle();
    // "Approve" is said over the briefing's last words, and its text is slow to come back.
    hand.mic.onSpeechStart();
    hand.mic.onUtterance(clip(), 16000);
    held.end();
    await settle();
    expect(getVoiceAssistantState().approvalBriefing?.stage).toBe("ready");
    // Well after the cue you start saying "wait": that is a new utterance, with its own moment.
    clock.mockReturnValue(5_000);
    hand.mic.onSpeechStart();
    hand.transcribed[0]!("approve");
    await settle();
    expect(executeClientAction).not.toHaveBeenCalled();
    clock.mockRestore();
  });

  it("leaves a request of more than one line to its card", async () => {
    const spoken: VoiceSpeakRequest[] = [];
    const executeClientAction = vi.fn();
    const script = "echo ready\npwd";
    connect({
      spoken,
      executeClientAction,
      workspace: context({ pendingApprovals: [approval("bot-thread", "req-bot", script)] }),
    });
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay()));
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    // Read with its line break as a space, the two commands would sound like one.
    for (const detail of [script, "echo ready pwd"]) {
      submitQuickBriefing(
        { ...approvalBriefing, detail },
        { environmentId: "env-1", threadId: "bot-thread", requestId: "req-bot" },
      );
      await settle();
      expect(getVoiceAssistantState().approvalBriefing).toBeNull();
      await submitVoiceAssistantUtterance("approve", { modeOverride: "voice-mode" });
      expect(executeClientAction).not.toHaveBeenCalled();
    }
    expect(spoken[0]?.text).toBe("Rex needs approval. Approve or decline it in the chat.");
  });

  it("still reads out a request that arrived while muted words were being transcribed", async () => {
    const spoken: VoiceSpeakRequest[] = [];
    const hand = handMic({
      spoken,
      executeClientAction: vi.fn(),
      workspace: context({ pendingApprovals: [approval("bot-thread", "req-bot")] }),
    });
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay()));
    openThreadVoiceMode(BOT_THREAD);
    await settle();
    hand.mic.onSpeechStart();
    hand.mic.onUtterance(clip(), 16000);
    // The request comes in while those words are transcribed; its briefing waits its turn.
    submitQuickBriefing(approvalBriefing, {
      environmentId: "env-1",
      threadId: "bot-thread",
      requestId: "req-bot",
    });
    await settle();
    expect(spoken).toEqual([]);
    toggleVoiceAssistantMute();
    hand.transcribed[0]!("how is it going");
    await settle();
    expect(spoken.at(-1)?.text).toContain("Rex needs approval");
    // Read out while muted, it is answered on its card: "approve" would not be heard.
    expect(getVoiceAssistantState().approvalBriefing).toBeNull();
  });

  it("reads out a request that arrived while you spoke, when you mute mid-sentence", async () => {
    const spoken: VoiceSpeakRequest[] = [];
    const hand = handMic({
      spoken,
      executeClientAction: vi.fn(),
      workspace: context({ pendingApprovals: [approval("bot-thread", "req-bot")] }),
    });
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay()));
    openThreadVoiceMode(BOT_THREAD);
    await settle();
    hand.mic.onSpeechStart();
    submitQuickBriefing(approvalBriefing, {
      environmentId: "env-1",
      threadId: "bot-thread",
      requestId: "req-bot",
    });
    await settle();
    expect(spoken).toEqual([]);
    // Muted before the sentence ends: its clip never comes, and the briefing must not wait on it.
    toggleVoiceAssistantMute();
    await settle();
    expect(spoken.at(-1)?.text).toContain("Rex needs approval");
  });

  it("takes the spoken answer away once you mute, and leaves the request to its card", async () => {
    const spoken: VoiceSpeakRequest[] = [];
    const executeClientAction = vi.fn();
    connect({
      spoken,
      executeClientAction,
      workspace: context({ pendingApprovals: [approval("bot-thread", "req-bot")] }),
    });
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay()));
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    submitQuickBriefing(approvalBriefing, {
      environmentId: "env-1",
      threadId: "bot-thread",
      requestId: "req-bot",
    });
    await settle();
    expect(getVoiceAssistantState().approvalBriefing?.stage).toBe("ready");
    toggleVoiceAssistantMute();
    expect(getVoiceAssistantState().approvalBriefing).toBeNull();
    // Whatever a recogniser reports after Unmute of words said before it decides nothing.
    toggleVoiceAssistantMute();
    await submitVoiceAssistantUtterance("approve", { modeOverride: "voice-mode" });
    expect(executeClientAction).not.toHaveBeenCalled();
    expect(spoken.at(-1)?.text).toBe("Approve or decline it in the chat.");
  });

  it("leaves a request whose spacing the voice can't say to its card", async () => {
    const executeClientAction = vi.fn();
    const command = 'mv "draft  copy.txt" draft.txt';
    connect({
      spoken: [],
      executeClientAction,
      workspace: context({ pendingApprovals: [approval("bot-thread", "req-bot", command)] }),
    });
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay()));
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    submitQuickBriefing(
      { ...approvalBriefing, detail: command },
      { environmentId: "env-1", threadId: "bot-thread", requestId: "req-bot" },
    );
    await settle();
    expect(getVoiceAssistantState().approvalBriefing).toBeNull();
    await submitVoiceAssistantUtterance("approve", { modeOverride: "voice-mode" });
    expect(executeClientAction).not.toHaveBeenCalled();
  });

  it("reads out a request that arrived while it was telling you to use the chat", async () => {
    const spoken: VoiceSpeakRequest[] = [];
    const held = heldPlayer(spoken);
    registerHostBridge({
      getWorkspaceContext: () => context({ pendingApprovals: [approval("bot-thread", "req-bot")] }),
      executeClientAction: vi.fn(),
      transcribePcm: async () => "",
      getApiBaseUrlAndHeaders: () => ({ baseUrl: "http://localhost:3773" }),
      fetchImpl: vi.fn() as unknown as typeof fetch,
      createTtsPlayer: () => held.player,
    });
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay()));
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    // "Approve" lands just as the request does, before anything was read out.
    const early = submitVoiceAssistantUtterance("approve", { modeOverride: "voice-mode" });
    await settle();
    submitQuickBriefing(approvalBriefing, {
      environmentId: "env-1",
      threadId: "bot-thread",
      requestId: "req-bot",
    });
    await settle();
    expect(getVoiceAssistantState().pendingBriefingCount).toBe(1);
    held.end();
    await early;
    await settle();
    // The queued briefing is read out, not left waiting behind a line that says it is being read.
    expect(getVoiceAssistantState().pendingBriefingCount).toBe(0);
    expect(spoken.at(-1)?.text).toContain("When I finish, say approve or deny.");
    expect(getVoiceAssistantState().approvalBriefing?.stage).toBe("ready");
  });

  it("keeps other words out of the bot's chat while it waits on an approval", async () => {
    const spoken: VoiceSpeakRequest[] = [];
    const executeClientAction = vi.fn();
    const bot = await briefApproval({ spoken, executeClientAction });
    expect(getVoiceAssistantState().approvalBriefing?.stage).toBe("ready");
    // Sent by voice it would queue behind the request, and a misheard "approve" would be a message.
    await submitVoiceAssistantUtterance("prove", { modeOverride: "voice-mode" });
    expect(bot.send).toHaveBeenCalledTimes(1);
    expect(spoken.at(-1)?.text).toBe("Say approve or deny, or answer it in the chat.");
    // What was read out still stands.
    await submitVoiceAssistantUtterance("approve", { modeOverride: "voice-mode" });
    expect(executeClientAction).toHaveBeenCalledTimes(1);
  });

  it("reads the approval, then cues and hands it to the voice for that request only", async () => {
    const spoken: VoiceSpeakRequest[] = [];
    const executeClientAction = vi.fn();
    const held = heldPlayer(spoken);
    registerHostBridge({
      getWorkspaceContext: () => context({ pendingApprovals: [approval("bot-thread", "req-bot")] }),
      executeClientAction,
      transcribePcm: async () => "",
      getApiBaseUrlAndHeaders: () => ({ baseUrl: "http://localhost:3773" }),
      fetchImpl: vi.fn() as unknown as typeof fetch,
      createTtsPlayer: () => held.player,
    });
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay()));
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    vi.mocked(playMatterAudioCue).mockClear();
    submitQuickBriefing(approvalBriefing, {
      environmentId: "env-1",
      threadId: "bot-thread",
      requestId: "req-bot",
    });
    await settle();
    // While it plays: read out for Talk, with nothing to answer yet and no cue.
    expect(spoken.at(-1)?.text).toContain("When I finish, say approve or deny.");
    expect(getVoiceAssistantState().approvalBriefing).toEqual({
      requestId: "req-bot",
      stage: "reading",
    });
    expect(playMatterAudioCue).not.toHaveBeenCalled();
    held.end();
    await settle();
    expect(playMatterAudioCue).toHaveBeenCalledWith("voice-mode-open");
    expect(getVoiceAssistantState().approvalBriefing).toEqual({
      requestId: "req-bot",
      stage: "ready",
    });
    await submitVoiceAssistantUtterance("approve", { modeOverride: "voice-mode" });
    expect(executeClientAction).toHaveBeenCalledWith(
      expect.objectContaining({ type: "respond-approval", requestId: "req-bot" }),
    );
    // Answered once: the same words don't answer it again while the answer is still landing.
    await submitVoiceAssistantUtterance("approve", { modeOverride: "voice-mode" });
    expect(executeClientAction).toHaveBeenCalledTimes(1);
  });

  it("drops the reading when new words cut the briefing off", async () => {
    const executeClientAction = vi.fn();
    registerHostBridge({
      getWorkspaceContext: () => context({ pendingApprovals: [approval("bot-thread", "req-bot")] }),
      executeClientAction,
      transcribePcm: async () => "",
      getApiBaseUrlAndHeaders: () => ({ baseUrl: "http://localhost:3773" }),
      fetchImpl: vi.fn() as unknown as typeof fetch,
      createTtsPlayer: () => heldPlayer([]).player,
    });
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay()));
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    vi.mocked(playMatterAudioCue).mockClear();
    submitQuickBriefing(approvalBriefing, {
      environmentId: "env-1",
      threadId: "bot-thread",
      requestId: "req-bot",
    });
    await settle();
    expect(getVoiceAssistantState().approvalBriefing?.stage).toBe("reading");
    await submitVoiceAssistantUtterance("approve", { modeOverride: "voice-mode" });
    await settle();
    expect(getVoiceAssistantState().approvalBriefing).toBeNull();
    expect(playMatterAudioCue).not.toHaveBeenCalledWith("voice-mode-open");
    expect(executeClientAction).not.toHaveBeenCalled();
    expect(getVoiceAssistantState().recentTurns.at(-1)?.text).toBe(
      "Approve or decline it in the chat.",
    );
  });

  it("keeps spoken words out of the bot's chat while it waits on a question's card", async () => {
    const spoken: VoiceSpeakRequest[] = [];
    connect({ spoken });
    const bot = replying({ kind: "reply", text: null });
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", relay(bot)));
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    await submitVoiceAssistantUtterance("deploy it", { modeOverride: "voice-mode" });
    bot.progress("question");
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
    // The briefing points at the card instead of inviting a spoken answer.
    expect(spoken.at(-1)?.text).toBe(
      "Rex has a question. Which environment? Answer on the card in the chat.",
    );
    expect(getVoiceAssistantState().statusLabel).toBeNull();
    await submitVoiceAssistantUtterance("production", { modeOverride: "voice-mode" });
    expect(bot.send).toHaveBeenCalledTimes(1);
    expect(spoken.at(-1)?.text).toBe("Answer on the card in the chat.");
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
