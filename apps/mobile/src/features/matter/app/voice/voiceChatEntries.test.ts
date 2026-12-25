import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";
import type { VoiceThreadMessage } from "@t3tools/client-runtime/matter/voice-transcript";

import { voiceChatEntry, withVoiceEntries } from "./voiceChatEntries";

const message = (id: string, second: number): VoiceThreadMessage => ({
  id,
  rowId: id,
  role: "user",
  text: id,
  at: DateTime.formatIso(DateTime.makeUnsafe(second * 1_000)),
});
const words = (...messages: ReadonlyArray<VoiceThreadMessage>) => ({
  messages,
  entries: messages.map((item) =>
    voiceChatEntry("chat", item, { cut: "Interrupted", lost: "Not sent" }),
  ),
});
const ids = ({ entries }: ReturnType<typeof withVoiceEntries>) =>
  entries.map(({ item }) => item.id);

describe("voice messages in a chat's transcript", () => {
  const typed = words(message("typed-10", 10), message("typed-30", 30)).entries;

  it("stand between the messages they were said between", () => {
    const voice = words(message("a", 5), message("b", 20), message("c", 40));
    expect(ids(withVoiceEntries(typed, voice, false))).toEqual([
      "a",
      "typed-10",
      "b",
      "typed-30",
      "c",
    ]);
  });

  it("wait for earlier history before standing above what is loaded", () => {
    const voice = words(message("a", 5), message("b", 20));
    expect(ids(withVoiceEntries(typed, voice, true))).toEqual(["typed-10", "b", "typed-30"]);
  });

  it("stand last while on their way, then hand their row to the chat's own message", () => {
    const spoken = { sent: true, turn: 3, before: new Set(["typed-10", "typed-30"]) };
    const voice = words({ ...message("live", 20), spoken });
    expect(ids(withVoiceEntries(typed, voice, false))).toEqual(["typed-10", "typed-30", "live"]);
    const own = words(message("global-voice:x:turn-3", 31)).entries;
    const landed = withVoiceEntries([...typed, ...own], voice, false);
    expect(ids(landed)).toEqual(["typed-10", "typed-30", "global-voice:x:turn-3"]);
    // Queued instead, the Queued line over the composer has them.
    expect(ids(withVoiceEntries(typed, voice, false, ["global-voice:x:turn-3"]))).toEqual([
      "typed-10",
      "typed-30",
    ]);
    expect(landed.spokenRows).toEqual(new Map([["global-voice:x:turn-3", "live"]]));
  });
});
