import { describe, expect, it } from "vite-plus/test";

import {
  completeMention,
  mentionOptions,
  mentionQuery,
  nearestMember,
  replaceMention,
  roomAudienceNames,
  roomDraftRouting,
  roomMessageAudience,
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
      text: "ask @ravi please",
      caret: 10,
    });
  });

  it("replaces the whole handle when the caret stands inside it", () => {
    expect(completeMention("ask @builder now", 8, "builder")).toEqual({
      text: "ask @builder now",
      caret: 13,
    });
    expect(completeMention("@scuot", 3, "scout")).toEqual({ text: "@scout ", caret: 7 });
    // The line break after the handle is not the space the new one brings.
    expect(completeMention("ask @bui\nthen ship", 6, "builder")).toEqual({
      text: "ask @builder \nthen ship",
      caret: 13,
    });
    // Words after the handle stay, and a handle typed at the end gains only its space.
    expect(completeMention("@ra, then", 3, "ravi").text).toBe("@ravi , then");
    expect(completeMention("hi @ra", 6, "ravi")).toEqual({ text: "hi @ravi ", caret: 9 });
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

describe("a past message's recipients", () => {
  it("shows no line only when the recipients are exactly today's members", () => {
    expect(roomMessageAudience(["a", "b"], ["b", "a"])).toBeNull();
    expect(roomMessageAudience(["a"], ["a", "b"])).toEqual(["a"]);
    // One member was replaced since: the count matches, the bots don't.
    expect(roomMessageAudience(["a", "b"], ["a", "c"])).toEqual(["a", "b"]);
    expect(roomMessageAudience([], ["a", "b"])).toBeNull();
  });

  it("names the bots it still knows and counts the ones it doesn't", () => {
    const nameOf = (id: string) => ({ a: "@ana", b: "@ben" })[id];
    expect(roomAudienceNames(["a", "x", "b", "y", "a"], nameOf)).toEqual({
      names: ["@ana", "@ben"],
      former: 2,
    });
  });
});
