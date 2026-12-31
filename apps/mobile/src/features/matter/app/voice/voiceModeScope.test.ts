import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import {
  composerVoiceTarget,
  normalizeExpectedBotId,
  resolveExpectedBotIdForThread,
  resolveVoiceModeScopeForLastChat,
  sameVoiceScope,
  showsVoiceBesideStop,
  voiceChatCovered,
  voiceChatKey,
  voiceConnectionForScope,
  voiceScopeComplete,
} from "./voiceModeScope";

const connection = (environmentId: string) => ({ environmentId });

describe("voice mode scope", () => {
  it("distinguishes voice stages for the same thread on different machines", () => {
    const original = { environmentId: "mac", threadId: "copy" };
    const key = voiceChatKey(original)!;
    const route = { name: "Chat", key: "pushed", params: original };
    expect(voiceChatCovered(key, route)).toBe(false);
    expect(
      voiceChatCovered(key, { ...route, params: { ...original, environmentId: "cloud" } }),
    ).toBe(true);
    expect(voiceChatCovered(key, { name: "Settings", key: "sheet" })).toBe(false);
  });

  it("connects a chat's session only to that chat's machine", () => {
    const fallsBack = (preferred: string | null) => connection(preferred === "a" ? "b" : "c");
    expect(voiceConnectionForScope({ environmentId: "a", threadId: "t" }, fallsBack)).toBeNull();
    expect(
      voiceConnectionForScope({ environmentId: "a", threadId: "t" }, (preferred) =>
        connection(preferred ?? "x"),
      ),
    ).toEqual({ environmentId: "a" });
    expect(
      voiceConnectionForScope({ environmentId: null, threadId: "t" }, () => connection("a")),
    ).toBeNull();
  });

  it("lets a session with no chat use any machine", () => {
    expect(
      voiceConnectionForScope({ environmentId: null, threadId: null }, () => connection("z")),
    ).toEqual({ environmentId: "z" });
  });

  it("treats a thread without its machine as incomplete", () => {
    expect(voiceScopeComplete({ environmentId: null, threadId: "t" })).toBe(false);
    expect(voiceScopeComplete({ environmentId: "a", threadId: "t" })).toBe(true);
    expect(voiceScopeComplete({ environmentId: null, threadId: null })).toBe(true);
  });

  it("opens a chat's own session, never an unscoped one, from a chat", () => {
    expect(composerVoiceTarget({ inThread: true, environmentId: "a", threadId: "t" })).toEqual({
      kind: "chat",
      environmentId: "a",
      threadId: "t",
    });
    expect(composerVoiceTarget({ inThread: true, environmentId: null, threadId: "t" })).toEqual({
      kind: "none",
    });
    expect(composerVoiceTarget({ inThread: true, environmentId: "a", threadId: null })).toEqual({
      kind: "none",
    });
    expect(composerVoiceTarget({ inThread: false, environmentId: "a", threadId: null })).toEqual({
      kind: "screen",
    });
  });

  it("offers Voice Mode beside Stop only while a reply streams into an empty draft", () => {
    const base = {
      circleKind: "stop" as const,
      voiceModeAvailable: true,
      voiceModeSupported: true,
      target: { kind: "chat", environmentId: "a", threadId: "t" } as const,
      dictating: false,
    };
    expect(showsVoiceBesideStop(base)).toBe(true);
    expect(showsVoiceBesideStop({ ...base, circleKind: "send" })).toBe(false);
    expect(showsVoiceBesideStop({ ...base, circleKind: "voice" })).toBe(false);
    expect(showsVoiceBesideStop({ ...base, voiceModeAvailable: false })).toBe(false);
    expect(showsVoiceBesideStop({ ...base, voiceModeSupported: false })).toBe(false);
    expect(showsVoiceBesideStop({ ...base, dictating: true })).toBe(false);
    expect(showsVoiceBesideStop({ ...base, target: { kind: "screen" } })).toBe(false);
  });

  it("includes expectedBotId in scope equality so switching bots or bot vs coding chat re-scopes", () => {
    expect(normalizeExpectedBotId("  atlas  ")).toBe("atlas");
    expect(normalizeExpectedBotId("   ")).toBeNull();
    expect(normalizeExpectedBotId(undefined)).toBeNull();

    const coding = { environmentId: "env-1", threadId: "thread-1" };
    const botA = { environmentId: "env-1", threadId: "thread-1", expectedBotId: "bot-a" };
    const botB = { environmentId: "env-1", threadId: "thread-1", expectedBotId: "bot-b" };

    expect(sameVoiceScope(coding, { ...coding, expectedBotId: null })).toBe(true);
    expect(sameVoiceScope(botA, { ...botA, expectedBotId: " bot-a " })).toBe(true);
    expect(sameVoiceScope(botA, botB)).toBe(false);
    expect(sameVoiceScope(botA, coding)).toBe(false);
    expect(sameVoiceScope(null, coding)).toBe(false);
  });

  it("resolves the parent bot's expectedBotId for matter-topic-* threads from thread lineage", () => {
    expect(
      resolveExpectedBotIdForThread({
        threadId: "matter-topic-9a8b7c",
        lineageRootThreadId: "matter-bot-atlas",
      }),
    ).toBe("atlas");

    // Without lineage root, a raw matter-topic-* id has no bot prefix on its own.
    expect(
      resolveExpectedBotIdForThread({
        threadId: "matter-topic-9a8b7c",
        lineageRootThreadId: null,
      }),
    ).toBeNull();

    // Direct bot main threads still resolve even before the shell loads.
    expect(
      resolveExpectedBotIdForThread({
        threadId: "matter-bot-nova",
        lineageRootThreadId: null,
      }),
    ).toBe("nova");

    // Ordinary coding threads resolve to null.
    expect(
      resolveExpectedBotIdForThread({
        threadId: "thread-coding-42",
        lineageRootThreadId: "thread-coding-42",
      }),
    ).toBeNull();

    // Store-started / Control Center last-chat scope reads actual shell lineage root.
    const envId = EnvironmentId.make("env-mac");
    const topicScope = resolveVoiceModeScopeForLastChat(
      { environmentId: envId, threadId: "matter-topic-sprint-plan" },
      (ref) =>
        ref.environmentId === envId && ref.threadId === "matter-topic-sprint-plan"
          ? {
              title: "Sprint plan",
              lineage: { rootThreadId: "matter-bot-atlas" },
            }
          : null,
    );
    expect(topicScope).toEqual({
      environmentId: envId,
      threadId: "matter-topic-sprint-plan",
      title: "Sprint plan",
      expectedBotId: "atlas",
    });
  });
});
