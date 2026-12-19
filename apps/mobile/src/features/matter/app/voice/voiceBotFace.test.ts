import {
  VOICE_RUNTIME_CLOSED,
  voiceRuntimeSessionInput,
  type VoiceRuntimeState,
} from "@t3tools/client-runtime/matter/voice-runtime";
import { describe, expect, it } from "vite-plus/test";

import { deriveVoiceSessionView } from "../../../../../../../matter/voice-assistant/voiceSessionView";
import {
  voiceBotAccentForTransition,
  voiceBotAudioEnergy,
  voiceBotFaceFrame,
  voiceBotFaceState,
} from "./voiceBotFace";
import type { VoiceModeSnapshot } from "./voiceModeStore";

function snapshotFor(
  overrides: Partial<VoiceRuntimeState>,
  viewOverrides?: Partial<VoiceModeSnapshot["view"]>,
): VoiceModeSnapshot {
  const runtime: VoiceRuntimeState = {
    ...VOICE_RUNTIME_CLOSED,
    open: true,
    status: "listening",
    ...overrides,
  };
  const view = {
    ...deriveVoiceSessionView(voiceRuntimeSessionInput(runtime)),
    ...viewOverrides,
  };
  return { runtime, scope: null, view };
}

describe("voiceBotFaceState", () => {
  it("maps connecting, listening, hearing, thinking, speaking, muted, and error states", () => {
    expect(voiceBotFaceState(snapshotFor({ status: "connecting" }))).toBe("connecting");
    expect(voiceBotFaceState(snapshotFor({ status: "listening" }))).toBe("listening");
    expect(voiceBotFaceState(snapshotFor({ status: "listening", liveTranscript: "hello" }))).toBe(
      "hearing",
    );
    expect(voiceBotFaceState(snapshotFor({ status: "thinking" }))).toBe("thinking");
    expect(voiceBotFaceState(snapshotFor({ status: "speaking" }))).toBe("speaking");
    expect(voiceBotFaceState(snapshotFor({ status: "listening", muted: true }))).toBe("muted");
    expect(voiceBotFaceState(snapshotFor({ error: "Disconnected" }))).toBe("error");
    expect(voiceBotFaceState(snapshotFor({ micBlocked: true }))).toBe("error");
    expect(
      voiceBotFaceState(snapshotFor({ status: "listening" }, { state: "tool", speaking: false })),
    ).toBe("thinking");
    expect(
      voiceBotFaceState(snapshotFor({ status: "speaking" }, { state: "tool", speaking: true })),
    ).toBe("speaking");
    expect(voiceBotFaceState(snapshotFor({ status: "listening" }, { state: "approval" }))).toBe(
      "thinking",
    );
    expect(voiceBotFaceState(snapshotFor({ status: "connecting", reconnecting: true }))).toBe(
      "connecting",
    );
  });
});

describe("voiceBotAccentForTransition", () => {
  it("emits expressive one-shot accents for key transitions", () => {
    expect(voiceBotAccentForTransition("listening", "hearing", false)).toBe("perk");
    expect(voiceBotAccentForTransition("hearing", "thinking", false)).toBe("tilt");
    expect(voiceBotAccentForTransition("thinking", "speaking", false)).toBe("lift");
    expect(voiceBotAccentForTransition("speaking", "hearing", true)).toBe("startle");
    expect(voiceBotAccentForTransition("listening", "error", false)).toBe("shake");
    expect(voiceBotAccentForTransition("listening", "listening", false)).toBeNull();
  });
});

describe("voiceBotAudioEnergy", () => {
  it("returns 0 outside speaking/hearing, scales with real audio level, and falls back smoothly at 0", () => {
    expect(voiceBotAudioEnergy("listening", 0.8, 1.2, 0.5, 42)).toBe(0);
    expect(voiceBotAudioEnergy("thinking", 0.8, 1.2, 0.5, 42)).toBe(0);
    expect(voiceBotAudioEnergy("muted", 0.8, 1.2, 0.5, 42)).toBe(0);

    const low = voiceBotAudioEnergy("speaking", 0.15, 0, 0, 42);
    const high = voiceBotAudioEnergy("speaking", 0.85, 0, 0, 42);
    expect(high).toBeGreaterThan(low);
    expect(high).toBeLessThanOrEqual(1);

    const fallback = voiceBotAudioEnergy("speaking", 0, 1.5, 0, 42);
    const pulsed = voiceBotAudioEnergy("speaking", 0, 1.5, 1, 42);
    expect(fallback).toBeGreaterThan(0);
    expect(pulsed).toBeGreaterThan(fallback);
  });
});

describe("voiceBotFaceFrame", () => {
  it("holds deterministic, time-invariant expressive poses when still (Reduce Motion / paused)", () => {
    const a = voiceBotFaceFrame({
      state: "thinking",
      timeSec: 0,
      level: 0,
      pulse: 0,
      seed: 123,
      still: true,
      accent: "tilt",
      accentProgress: 0.5,
    });
    const b = voiceBotFaceFrame({
      state: "thinking",
      timeSec: 9.7,
      level: 0,
      pulse: 1,
      seed: 123,
      still: true,
      accent: "tilt",
      accentProgress: 0.5,
    });
    expect(a).toEqual(b);
    expect(a.mouth.opacity).toBe(0);
    expect(a.leftEye.height).not.toBe(a.rightEye.height);

    const muted = voiceBotFaceFrame({
      state: "muted",
      timeSec: 2,
      level: 0,
      pulse: 0,
      seed: 123,
      still: true,
      accent: null,
      accentProgress: 1,
    });
    const listening = voiceBotFaceFrame({
      state: "listening",
      timeSec: 2,
      level: 0,
      pulse: 0,
      seed: 123,
      still: true,
      accent: null,
      accentProgress: 1,
    });
    expect(muted.leftEye.height).toBeLessThan(listening.leftEye.height * 0.5);

    const speakingStill = voiceBotFaceFrame({
      state: "speaking",
      timeSec: 2,
      level: 0,
      pulse: 0,
      seed: 123,
      still: true,
      accent: null,
      accentProgress: 1,
    });
    expect(speakingStill.mouth.opacity).toBeGreaterThan(0);
    expect(speakingStill.mouth.height).toBeGreaterThan(0);
  });

  it("modulates mouth and aura with audio level while speaking and closes mouth when listening", () => {
    const quiet = voiceBotFaceFrame({
      state: "speaking",
      timeSec: 1.0,
      level: 0.1,
      pulse: 0,
      seed: 7,
      still: false,
      accent: null,
      accentProgress: 1,
    });
    const loud = voiceBotFaceFrame({
      state: "speaking",
      timeSec: 1.0,
      level: 0.9,
      pulse: 0,
      seed: 7,
      still: false,
      accent: null,
      accentProgress: 1,
    });
    expect(loud.mouth.height).toBeGreaterThan(quiet.mouth.height);
    expect(loud.mouth.width).toBeGreaterThan(quiet.mouth.width);
    expect(loud.auraScale).toBeGreaterThan(quiet.auraScale);
    expect(loud.auraOpacity).toBeGreaterThan(quiet.auraOpacity);

    const listening = voiceBotFaceFrame({
      state: "listening",
      timeSec: 1.0,
      level: 0.9,
      pulse: 0,
      seed: 7,
      still: false,
      accent: null,
      accentProgress: 1,
    });
    expect(listening.mouth.opacity).toBe(0);
    expect(listening.mouth.height).toBe(0);
  });
});
