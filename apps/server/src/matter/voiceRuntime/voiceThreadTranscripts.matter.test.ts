import { describe, expect, it } from "vite-plus/test";

import {
  decodeVoiceTranscriptFile,
  decodeVoiceTranscriptMessage,
  EMPTY_VOICE_TRANSCRIPTS,
  isRepeatedVoiceTranscript,
  upsertVoiceTranscriptMessage,
} from "./voiceThreadTranscripts.ts";

const message = (id: string, at: string, text = id) => ({ id, role: "user", text, at }) as const;

describe("voice thread transcripts", () => {
  it("keeps a thread's messages in time order and replaces a growing reply in place", () => {
    let file = upsertVoiceTranscriptMessage(
      EMPTY_VOICE_TRANSCRIPTS,
      "t1",
      message("b", "2026-12-05T10:00:02.000Z"),
      "2026-12-05T10:00:02.000Z",
    );
    file = upsertVoiceTranscriptMessage(
      file,
      "t1",
      message("a", "2026-12-05T10:00:01.000Z"),
      "2026-12-05T10:00:03.000Z",
    );
    file = upsertVoiceTranscriptMessage(
      file,
      "t1",
      message("b", "2026-12-05T10:00:02.000Z", "b, longer"),
      "2026-12-05T10:00:04.000Z",
    );
    expect(file.threads.t1?.messages.map((item) => [item.id, item.text])).toEqual([
      ["a", "a"],
      ["b", "b, longer"],
    ]);
  });

  it("drops malformed input from the file and from requests", () => {
    expect(decodeVoiceTranscriptMessage({ id: "x", role: "system", text: "", at: "now" })).toBe(
      null,
    );
    expect(
      decodeVoiceTranscriptMessage({ id: "", role: "user", text: "hi", at: "2026-12-05" }),
    ).toBe(null);
    const file = decodeVoiceTranscriptFile({
      threads: {
        t1: {
          updatedAt: "2026-12-05T10:00:00.000Z",
          messages: [message("ok", "2026-12-05T10:00:00.000Z"), { id: 3 }],
        },
        t2: "nope",
      },
    });
    expect(Object.keys(file.threads)).toEqual(["t1"]);
    expect(file.threads.t1?.messages).toHaveLength(1);
  });

  it("keeps text as it came, and none of an older iPhone app's copies", () => {
    const at = "2026-12-05T10:00:00.000Z";
    const reply = { id: "voice:1", role: "assistant", text: "[softly] See arr[index].", at };
    const kept = decodeVoiceTranscriptMessage(reply)!;
    expect(kept.text).toBe(reply.text);
    expect(isRepeatedVoiceTranscript(kept)).toBe(false);
    expect(isRepeatedVoiceTranscript(message("voice-ios-abc-1", at))).toBe(true);
  });

  it("keeps a cut-off reply's mark, and only on replies", () => {
    const at = "2026-12-05T10:00:00.000Z";
    expect(
      decodeVoiceTranscriptMessage({ id: "r", role: "assistant", text: "So", at, cut: true }),
    ).toEqual({ id: "r", role: "assistant", text: "So", at, cut: true });
    expect(decodeVoiceTranscriptMessage({ ...message("u", at), cut: true })).toEqual(
      message("u", at),
    );
    expect(
      decodeVoiceTranscriptMessage({ id: "r", role: "assistant", text: "So", at, cut: "yes" }),
    ).toEqual({ id: "r", role: "assistant", text: "So", at });
  });
});
