import { describe, expect, it } from "vite-plus/test";

import {
  DEFAULT_VOICE_SERVER_TTS_PREFERENCES,
  ELEVENLABS_PREMADE_VOICES,
} from "../../../../matter/voice-assistant/types.ts";
import { readElevenLabsVoiceDetail, voicePickerList } from "./voicePicker.ts";

const RIVER = "SAz9YHcvj6GT2YYXdXww";
const SARAH = "EXAVITQu4vr4xnSDxMaL";
const CUSTOM = "abcdefghijklmnopqrst";

describe("readElevenLabsVoiceDetail", () => {
  it("reads the name, the one-word label and the preview clip", () => {
    expect(
      readElevenLabsVoiceDetail({
        voice_id: RIVER,
        name: "River",
        labels: { descriptive: "relaxed", description: "calm" },
        description: "A long description.",
        preview_url: "https://storage.googleapis.com/eleven-public-prod/premade/river.mp3",
      }),
    ).toEqual({
      name: "River",
      description: "relaxed",
      previewUrl: "https://storage.googleapis.com/eleven-public-prod/premade/river.mp3",
    });
  });

  it("drops a preview that isn't plain https, since phones play it directly", () => {
    for (const preview_url of ["http://example.com/a.mp3", "file:///etc/passwd", "", null]) {
      expect(readElevenLabsVoiceDetail({ name: "X", preview_url })?.previewUrl).toBeNull();
    }
  });

  it("rejects a body that isn't a voice", () => {
    expect(readElevenLabsVoiceDetail(null)).toBeNull();
    expect(readElevenLabsVoiceDetail("nope")).toBeNull();
  });
});

describe("voicePickerList", () => {
  const details = new Map([
    [RIVER, { name: "River", description: "relaxed", previewUrl: "https://x.test/river.mp3" }],
    [CUSTOM, { name: "My Clone", description: null, previewUrl: "https://x.test/me.mp3" }],
  ]);

  it("lists the desktop's voices in order and marks the saved one", () => {
    const list = voicePickerList({
      preferences: { ...DEFAULT_VOICE_SERVER_TTS_PREFERENCES, elevenlabsVoice: SARAH },
      available: true,
      details,
    });
    expect(list.voices.map((voice) => voice.id)).toEqual(
      ELEVENLABS_PREMADE_VOICES.map((voice) => voice.id),
    );
    expect(list.selectedVoiceId).toBe(SARAH);
    expect(list.voices[0]).toEqual({
      id: RIVER,
      name: "River",
      description: "relaxed",
      previewUrl: "https://x.test/river.mp3",
      custom: false,
    });
    expect(list.voices[1]?.previewUrl).toBeNull();
  });

  it("leads with a custom voice, which wins over the preset", () => {
    const list = voicePickerList({
      preferences: { ...DEFAULT_VOICE_SERVER_TTS_PREFERENCES, customVoiceId: CUSTOM },
      available: true,
      details,
    });
    expect(list.voices[0]).toMatchObject({ id: CUSTOM, name: "My Clone", custom: true });
    expect(list.selectedVoiceId).toBe(CUSTOM);
  });

  it("offers no previews without an ElevenLabs key", () => {
    const list = voicePickerList({
      preferences: DEFAULT_VOICE_SERVER_TTS_PREFERENCES,
      available: false,
      details,
    });
    expect(list.available).toBe(false);
    expect(list.voices.every((voice) => voice.previewUrl === null)).toBe(true);
  });
});
