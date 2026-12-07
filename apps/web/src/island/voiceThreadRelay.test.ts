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
  submitQuickBriefing,
  submitVoiceAssistantUtterance,
} from "./voiceAssistantStore";
import { registerVoiceThreadRelay, voiceThreadRelay } from "./voiceThreadRelay";
import { DEFAULT_VOICE_ASSISTANT_SETTINGS } from "../../../../matter/voice-assistant/types";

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
}) {
  registerHostBridge({
    getWorkspaceContext: () => input.workspace ?? context(),
    executeClientAction: vi.fn(),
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
    const first = { voice: null, send: async () => null };
    const second = { voice: "abc", send: async () => null };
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
    const send = vi.fn(async () => "Done, the build is green.");
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", { voice: "VoiceA1", send }));
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });

    const response = await submitVoiceAssistantUtterance("how is the build", {
      modeOverride: "voice-mode",
    });

    expect(send).toHaveBeenCalledWith("how is the build", expect.any(AbortSignal));
    // The voice assistant's own /turn never runs.
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(response?.spokenReply).toBe("Done, the build is green.");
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
  });

  it("stays quiet when the bot has nothing to say", async () => {
    const spoken: VoiceSpeakRequest[] = [];
    connect({ spoken });
    cleanups.push(
      registerVoiceThreadRelay("env-1", "bot-thread", { voice: null, send: async () => null }),
    );
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    await submitVoiceAssistantUtterance("hello", { modeOverride: "voice-mode" });
    expect(spoken).toEqual([]);
    expect(getVoiceAssistantState().phase).toBe("idle");
  });

  it("aborts the wait for a reply when the user cuts in", async () => {
    connect({ spoken: [] });
    let signal: AbortSignal | null = null;
    const send = vi.fn(
      (_text: string, abort: AbortSignal) =>
        new Promise<string | null>((resolve) => {
          signal = abort;
          abort.addEventListener("abort", () => resolve(null));
        }),
    );
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", { voice: null, send }));
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    const pending = submitVoiceAssistantUtterance("start the deploy", {
      modeOverride: "voice-mode",
    });
    await Promise.resolve();
    expect(getVoiceAssistantState().phase).toBe("thinking");
    bargeInVoiceAssistant();
    expect(await pending).toBeNull();
    expect(signal!.aborted).toBe(true);
  });

  it("answers only the bot's own approval by voice", async () => {
    const send = vi.fn(async () => "Sent.");
    connect({
      spoken: [],
      workspace: context({
        pendingApprovals: [
          {
            environmentId: "env-1",
            threadId: "someone-else",
            threadTitle: "Other",
            requestId: "req-1",
            requestKind: "command",
            title: "Bash",
            detail: null,
            reason: null,
          },
        ],
      }),
    });
    cleanups.push(registerVoiceThreadRelay("env-1", "bot-thread", { voice: null, send }));
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    const response = await submitVoiceAssistantUtterance("yes", { modeOverride: "voice-mode" });
    // Another chat's approval is not this bot's: "yes" goes to the bot as words.
    expect(send).toHaveBeenCalledWith("yes", expect.any(AbortSignal));
    expect(response?.route).toBe("direct-reply");
  });

  it("drops finished-run briefings while talking to a bot", () => {
    connect({ spoken: [] });
    cleanups.push(
      registerVoiceThreadRelay("env-1", "bot-thread", { voice: null, send: async () => null }),
    );
    openThreadVoiceMode(BOT_THREAD, { autoStartHandsFree: false });
    submitQuickBriefing({
      kind: "completed",
      threadTitle: "Rex",
      projectTitle: null,
      detail: null,
      latestAssistantMessage: "Done.",
    });
    expect(getVoiceAssistantState().pendingBriefingCount).toBe(0);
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
