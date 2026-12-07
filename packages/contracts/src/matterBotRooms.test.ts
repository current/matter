import { describe, expect, it } from "@effect/vitest";

import {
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
});
