import { describe, expect, it } from "vite-plus/test";

import {
  DEFAULT_VOICE_SERVER_TTS_PREFERENCES,
  ELEVENLABS_PREMADE_VOICES,
} from "../../../../matter/voice-assistant/types.ts";
import {
  readElevenLabsVoiceDetail,
  readVoiceLibraryPage,
  readVoiceLibraryQuery,
  voiceLibraryUrl,
  voicePickerList,
} from "./voicePicker.ts";

const RIVER = "SAz9YHcvj6GT2YYXdXww";
const SARAH = "EXAVITQu4vr4xnSDxMaL";
const CUSTOM = "abcdefghijklmnopqrst";

describe("readElevenLabsVoiceDetail", () => {
  it("reads the name, the one-word label, the traits and the preview clip", () => {
    expect(
      readElevenLabsVoiceDetail({
        voice_id: RIVER,
        name: "River",
        labels: { descriptive: "relaxed", accent: "american", age: "middle_aged" },
        description: "A long description.",
        preview_url: "https://storage.googleapis.com/eleven-public-prod/premade/river.mp3",
      }),
    ).toEqual({
      name: "River",
      description: "relaxed",
      previewUrl: "https://storage.googleapis.com/eleven-public-prod/premade/river.mp3",
      traits: ["american", "middle aged"],
    });
  });

  it('splits ElevenLabs\' "Name - tagline" into the name and its line', () => {
    expect(
      readElevenLabsVoiceDetail({ name: "George - Warm, Captivating Storyteller" }),
    ).toMatchObject({ name: "George", description: "Warm, Captivating Storyteller" });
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
      source: "preset",
      traits: [],
    });
    expect(list.voices[1]?.previewUrl).toBeNull();
  });

  it("leads with a custom voice, which wins over the preset", () => {
    const list = voicePickerList({
      preferences: { ...DEFAULT_VOICE_SERVER_TTS_PREFERENCES, customVoiceId: CUSTOM },
      available: true,
      details,
    });
    expect(list.voices[0]).toMatchObject({
      id: CUSTOM,
      name: "My Clone",
      custom: true,
      source: "custom",
    });
    expect(list.selectedVoiceId).toBe(CUSTOM);
  });

  it("follows the presets with the account's other voices, and names a library voice it saved", () => {
    const LIBRARY = "xPJ01HVyAnwIcYIyG50D";
    const list = voicePickerList({
      preferences: {
        ...DEFAULT_VOICE_SERVER_TTS_PREFERENCES,
        customVoiceId: LIBRARY,
        customVoiceName: "Jack",
      },
      available: true,
      details,
      accountIds: [SARAH, CUSTOM],
    });
    expect(list.voices.map((voice) => [voice.id, voice.source, voice.custom])).toEqual([
      [LIBRARY, "custom", true],
      ...ELEVENLABS_PREMADE_VOICES.map((voice) => [voice.id, "preset", false]),
      [CUSTOM, "account", true],
    ]);
    expect(list.voices[0]?.name).toBe("Jack");
    expect(list.library).toBe(true);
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

describe("Voice Library", () => {
  it("keeps only the query a client may send", () => {
    expect(
      readVoiceLibraryQuery(
        new URLSearchParams({
          search: "  narrator ",
          gender: "robot",
          accent: "British",
          language: "english!",
          sort: "popular",
          page: "2",
        }),
      ),
    ).toEqual({ search: "narrator", accent: "british", sort: "popular", page: 2 });
    expect(voiceLibraryUrl({ sort: "popular", page: 2 })).toBe(
      "https://api.elevenlabs.io/v1/shared-voices?page_size=30&page=2&sort=usage_character_count_1y",
    );
  });

  it("reads a page, marking voices that cost more and dropping unsafe previews", () => {
    expect(
      readVoiceLibraryPage({
        has_more: true,
        voices: [
          {
            voice_id: "xPJ01HVyAnwIcYIyG50D",
            public_owner_id: "owner",
            name: "Jack - Documentary Narrator",
            accent: "american",
            gender: "male",
            age: "middle_aged",
            descriptive: "confident",
            use_case: "narrative_story",
            language: "en",
            rate: 2,
            preview_url: "http://insecure.test/a.mp3",
          },
          { voice_id: "bad id", name: "Nope" },
        ],
      }),
    ).toEqual({
      hasMore: true,
      available: true,
      voices: [
        {
          id: "xPJ01HVyAnwIcYIyG50D",
          name: "Jack",
          description: "Documentary Narrator",
          traits: ["american", "male", "middle aged", "narrative story"],
          language: "en",
          previewUrl: null,
          creditMultiplier: 2,
        },
      ],
    });
  });
});
