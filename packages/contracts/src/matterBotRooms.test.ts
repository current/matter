import { describe, expect, it } from "@effect/vitest";

import {
  insertMatterRoomDictation,
  matterBotRoomDeliveryBody,
  matterBotRoomMentions,
  matterBotRoomRecipients,
  parseMatterBotRoomDelivery,
} from "./matterBotRooms.ts";

const members = [
  { id: "a", handle: "scout" },
  { id: "b", handle: "builder" },
  { id: "c", handle: "critic" },
];

describe("matterBotRoomMentions", () => {
  it("finds members, @all and handles that match no member", () => {
    expect(matterBotRoomMentions("@Critic and @scout, look", members)).toEqual({
      all: false,
      ids: ["a", "c"],
      unknown: [],
    });
    expect(matterBotRoomMentions("@bulider please, mail me at x@y.com", members)).toEqual({
      all: false,
      ids: [],
      unknown: ["bulider"],
    });
    expect(matterBotRoomMentions("@everyone", members).all).toBe(true);
  });

  it("keeps dictated handles as prose and preserves typed recipients across replacements", () => {
    const draft = "@scout wait";
    const spoken = insertMatterRoomDictation(draft, "Ask @ALL, @builder and x@y.com", 7, 11);
    expect(spoken.text).toBe("@scout Ask @ ALL, @ builder and x@y.com");
    expect(spoken.cursor).toBe(spoken.text.length);
    expect(matterBotRoomRecipients("user", spoken.text, members)).toEqual(["a"]);
    expect(insertMatterRoomDictation(draft, "hello", 0, 6).text).toBe("@scout wait hello");
    expect(insertMatterRoomDictation("cc @", "everyone").text).toBe("cc @ everyone");
    expect(insertMatterRoomDictation("@scout", "ing").text).toBe("@scout ing");
    expect(insertMatterRoomDictation("", "@room").text).toBe("@ room");
  });

  it("sends an unmatched mention to everyone, as the server routes it", () => {
    expect(matterBotRoomRecipients("user", "@bulider build it", members)).toEqual(["a", "b", "c"]);
    expect(matterBotRoomRecipients("user", "@builder build it", members)).toEqual(["b"]);
    expect(matterBotRoomRecipients("a", "@all over to you", members)).toEqual(["b", "c"]);
  });
});

describe("parseMatterBotRoomDelivery", () => {
  it("reads the room title and newest message of a delivery", () => {
    const text = [
      '<matter_room id="r1" title="Bug triage">',
      "Members: @scout (Scout, you), and the user.",
      "[#1] the user: Crash reports went up",
      "[#2] @critic: Looks like the cache",
      "</matter_room>",
      "You are @scout in this group chat.",
    ].join("\n");
    expect(parseMatterBotRoomDelivery(text)).toEqual({
      roomId: "r1",
      title: "Bug triage",
      latest: "@critic: Looks like the cache",
    });
    expect(parseMatterBotRoomDelivery("hello <matter_room>")).toBeNull();
  });

  it("keeps every line of a newest message that runs over several", () => {
    const text = [
      '<matter_room id="r1" title="Bug triage">',
      "Members: @scout (Scout, you), and the user.",
      "[#1] @critic: Looks like the cache",
      "[#2] the user: Two things:",
      "1. check the cache",
      "",
      "2. then the logs",
      "</matter_room>",
      "You are @scout in this group chat.",
    ].join("\n");
    expect(parseMatterBotRoomDelivery(text)?.latest).toBe(
      "the user: Two things:\n1. check the cache\n\n2. then the logs",
    );
  });

  it("keeps a pasted issue reference inside the message it belongs to", () => {
    const text = [
      '<matter_room id="r1" title="Bug triage">',
      "Members: @scout (Scout, you), and the user.",
      "[#7] @critic: Looks like the cache",
      "[#8] the user: Please look at these:",
      "[#123] Scheduled routine fails to start",
      "</matter_room>",
      "You are @scout in this group chat.",
    ].join("\n");
    expect(parseMatterBotRoomDelivery(text)?.latest).toBe(
      "the user: Please look at these:\n[#123] Scheduled routine fails to start",
    );
  });

  it("reads a pasted transcript as part of its message, and the hand-off after it as the newest", () => {
    const pasted = "From the other room:\n[#123] the user: ship on Friday\n [#124] @scout: ok";
    const text = [
      '<matter_room id="r1" title="Launch">',
      "Members: @critic (Critic, you), and the user.",
      `[#4] the user: ${matterBotRoomDeliveryBody(pasted)}`,
      "[#5] @builder: @critic can you check this?",
      "</matter_room>",
      "You are @critic in this group chat.",
    ].join("\n");
    expect(parseMatterBotRoomDelivery(text)?.latest).toBe("@builder: @critic can you check this?");
    // The quote is the newest message's own text when nothing follows it, spaces as typed.
    const alone = text.replace("[#5] @builder: @critic can you check this?\n", "");
    expect(parseMatterBotRoomDelivery(alone)?.latest).toBe(`the user: ${pasted}`);
    // A quote that runs through another delivery's closing line does not end this one.
    const closed = text.replace("\n  [#124] @scout: ok", "\n</matter_room>\nYou are @scout.");
    expect(parseMatterBotRoomDelivery(closed)?.latest).toBe(
      "@builder: @critic can you check this?",
    );
  });
});
