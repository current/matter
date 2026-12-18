import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { MatterVoiceList } from "./matterVoice.ts";

const decode = Schema.decodeUnknownSync(MatterVoiceList);

describe("MatterVoiceList", () => {
  it("decodes an older server's list, which has no sources or library", () => {
    const older = {
      voices: [
        {
          id: "SAz9YHcvj6GT2YYXdXww",
          name: "River",
          description: null,
          previewUrl: null,
          custom: false,
        },
      ],
      selectedVoiceId: "SAz9YHcvj6GT2YYXdXww",
      available: true,
    };
    expect(decode(older)).toEqual(older);
  });

  it("keeps the fields older clients read when a newer server adds its own", () => {
    const list = decode({
      voices: [
        {
          id: "xPJ01HVyAnwIcYIyG50D",
          name: "Jack",
          description: "Documentary Narrator",
          previewUrl: "https://example.test/jack.mp3",
          custom: true,
          source: "account",
          traits: ["american", "male"],
        },
      ],
      selectedVoiceId: "xPJ01HVyAnwIcYIyG50D",
      available: true,
      library: true,
    });
    expect(list.voices[0]).toMatchObject({ id: "xPJ01HVyAnwIcYIyG50D", custom: true });
    expect(list.library).toBe(true);
  });
});
