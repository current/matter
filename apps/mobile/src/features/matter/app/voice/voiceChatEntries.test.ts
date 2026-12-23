import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { voiceChatEntry, withVoiceEntries } from "./voiceChatEntries";

const said = (id: string, second: number) =>
  voiceChatEntry(
    "chat",
    {
      id,
      rowId: id,
      role: "user",
      text: id,
      at: DateTime.formatIso(DateTime.makeUnsafe(second * 1_000)),
      streaming: false,
    },
    { cut: "Interrupted", lost: "Not sent" },
  );
const ids = (entries: ReturnType<typeof withVoiceEntries>) => entries.map(({ item }) => item.id);

describe("voice messages in a chat's transcript", () => {
  const typed = [said("typed-10", 10), said("typed-30", 30)];

  it("stand between the messages they were said between", () => {
    expect(
      ids(withVoiceEntries(typed, [said("a", 5), said("b", 20), said("c", 40)], false)),
    ).toEqual(["a", "typed-10", "b", "typed-30", "c"]);
  });

  it("wait for earlier history before standing above what is loaded", () => {
    expect(ids(withVoiceEntries(typed, [said("a", 5), said("b", 20)], true))).toEqual([
      "typed-10",
      "b",
      "typed-30",
    ]);
  });
});
