import { describe, expect, it } from "vite-plus/test";

import {
  composerVoiceTarget,
  showsVoiceBesideStop,
  voiceConnectionForScope,
  voiceScopeComplete,
} from "./voiceModeScope";

const connection = (environmentId: string) => ({ environmentId });

describe("voice mode scope", () => {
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
});
