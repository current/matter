import { describe, expect, it } from "vite-plus/test";

import { pairRoomLanding } from "./botRoomLanding";

describe("pairRoomLanding", () => {
  it("lands each reply out of its own bot's live row, the one answering that message first", () => {
    const messages = [
      { id: "m1", speaker: "user", parentId: null },
      { id: "m2", speaker: "nova", parentId: "m1" },
      { id: "m3", speaker: "rex", parentId: null },
    ];
    const row = (id: string, botId: string, messageId: string) => ({ id, botId, messageId });
    const { landed, ended } = pairRoomLanding(["m2", "m3"], messages, [
      row("d0", "nova", "m0"),
      row("d1", "nova", "m1"),
      row("d2", "juno", "m1"),
    ]);
    expect([...landed]).toEqual([
      ["m2", "d1"],
      ["m3", null],
    ]);
    expect(ended).toEqual(["d0", "d2"]);
  });
});
