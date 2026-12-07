import { describe, expect, it } from "vite-plus/test";

import {
  completeMention,
  mentionOptions,
  mentionQuery,
  nearestMember,
  replaceMention,
  roomDraftRouting,
} from "./roomText";

const members = [
  { handle: "ravi", name: "Ravi" },
  { handle: "scout", name: "Scout" },
];

describe("room mentions", () => {
  it("reads the handle being typed at the caret", () => {
    expect(mentionQuery("ask @ra", 7)).toBe("ra");
    expect(mentionQuery("@", 1)).toBe("");
    expect(mentionQuery("mail me@ra", 10)).toBeNull();
    expect(mentionQuery("ask @ra now", 11)).toBeNull();
  });

  it("completes the handle and moves the caret after it", () => {
    expect(completeMention("ask @ra please", 7, "ravi")).toEqual({
      text: "ask @ravi  please",
      caret: 10,
    });
  });

  it("offers matching members, then Everyone", () => {
    expect(mentionOptions("", members, "Everyone").map((option) => option.handle)).toEqual([
      "ravi",
      "scout",
      "all",
    ]);
    expect(mentionOptions("s", members, "Everyone").map((option) => option.handle)).toEqual([
      "scout",
    ]);
    expect(mentionOptions(null, members, "Everyone")).toEqual([]);
  });

  const room = [
    { id: "a", handle: "scout", name: "Scout", enabled: true },
    { id: "b", handle: "builder", name: "Builder", enabled: true },
    { id: "c", handle: "critic", name: "Critic", enabled: true },
  ];

  it("routes a draft as the server will, and names a handle that matches nobody", () => {
    expect(roomDraftRouting("ship it", room, 0)).toMatchObject({
      recipientIds: ["a", "b", "c"],
      unknown: [],
      everyone: true,
      nobody: false,
    });
    expect(roomDraftRouting("@critic look", room, 0)).toMatchObject({
      recipientIds: ["c"],
      unknown: [],
      everyone: false,
    });
    // A typo reaches everyone unless the composer holds it back.
    expect(roomDraftRouting("@crtiic look", room, 0)).toMatchObject({
      recipientIds: ["a", "b", "c"],
      unknown: ["crtiic"],
    });
    expect(roomDraftRouting("@scout and @crtiic", room, 0)).toMatchObject({
      recipientIds: ["a"],
      unknown: ["crtiic"],
    });
  });

  it("skips paused and retired bots, and says when nobody is left", () => {
    const paused = room.map((bot) => (bot.id === "c" ? { ...bot, enabled: false } : bot));
    expect(roomDraftRouting("ship it", paused, 0)).toMatchObject({
      recipientIds: ["a", "b"],
      everyone: false,
      nobody: false,
    });
    // A paused bot's handle reaches nobody, so it is held like a typo.
    expect(roomDraftRouting("@critic look", paused, 0).unknown).toEqual(["critic"]);
    expect(roomDraftRouting("ship it", room, 1).everyone).toBe(false);
    expect(
      roomDraftRouting(
        "ship it",
        room.map((bot) => ({ ...bot, enabled: false })),
        0,
      ),
    ).toMatchObject({ recipientIds: [], nobody: true });
  });

  it("suggests the member a mistyped handle meant", () => {
    expect(nearestMember("crtiic", room)?.handle).toBe("critic");
    expect(nearestMember("bui", room)?.handle).toBe("builder");
    expect(nearestMember("types", room)).toBeNull();
    expect(nearestMember("x", [{ handle: "ab" }])).toBeNull();
  });

  it("never suggests a handle the room reads as everyone", () => {
    expect(nearestMember("rom", [{ handle: "room" }, { handle: "ravi" }])).toBeNull();
  });

  it("rewrites every mention of a handle and nothing else", () => {
    expect(
      replaceMention("@Crtiic look, then @crtiic again; mail x@crtiic.com", "crtiic", "critic"),
    ).toBe("@critic look, then @critic again; mail x@crtiic.com");
  });
});
