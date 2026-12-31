import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import {
  checkedReactions,
  reactionRequest,
  reactionRequests,
  reactionsByMessage,
} from "./matterBotReactions";

const environmentId = EnvironmentId.make("paired");
const botId = "f6409dd9-26f0-4ca8-aa49-5d50b89c0020";
const threadId = ThreadId.make("matter-topic-a");
const roomId = "2199b98d-1512-4c43-9846-d44ed638ec14";
const direct = { botId, threadId };
const change = { messageId: "saved", emoji: "❤️", on: true } as const;
const heart = { messageId: change.messageId, emoji: change.emoji, count: 3, mine: true };
const reactions = [heart, { ...heart, emoji: "👍", mine: false }, { ...heart, messageId: "other" }];

describe("native chat reactions", () => {
  it("uses the saved message and exact topic or discussion, and rejects stale receipts", () => {
    expect(reactionRequest(environmentId, direct)).toEqual({
      method: "GET",
      path: `/api/mattr/native-bots/${botId}/reactions?threadId=${threadId}`,
    });
    expect(reactionRequest(environmentId, direct, change)).toEqual({
      method: "POST",
      path: `/api/mattr/native-bots/${botId}/reactions`,
      body: { environmentId, threadId, ...change },
    });
    const removing = { ...change, on: false };
    expect(reactionRequest(environmentId, { roomId }, removing)).toEqual({
      method: "POST",
      path: `/api/mattr/native-bot-rooms/${roomId}/reactions`,
      body: { environmentId, roomId, ...removing },
    });
    const page = { environmentId, ...direct, reactions, writable: false };
    const result = checkedReactions(environmentId, direct, page);
    expect(result).toMatchObject({ writable: false });
    expect(reactionsByMessage(result.reactions).get("saved")).toEqual(reactions.slice(0, 2));
    for (const mismatch of [
      { environmentId: "other" },
      { threadId: "matter-topic-b" },
      { botId: roomId },
    ])
      expect(() => checkedReactions(environmentId, direct, { ...page, ...mismatch })).toThrow();
    expect(() =>
      checkedReactions(environmentId, { roomId }, { environmentId, roomId: botId, reactions }),
    ).toThrow();
    expect(() =>
      checkedReactions(environmentId, { roomId }, { environmentId, roomId, reactions }, removing),
    ).toThrow();
    expect(
      checkedReactions(
        environmentId,
        { roomId },
        { environmentId, roomId, reactions: reactions.slice(1) },
        removing,
      ).reactions,
    ).toEqual(reactions.slice(1));
  });

  it("does not let a poll undo a write or two fast taps race their full snapshots", () => {
    const requests = reactionRequests();
    const earlier = requests.read();
    expect(requests.startWrite()).toBe(true);
    expect(earlier()).toBe(false);
    const during = requests.read();
    expect(requests.startWrite()).toBe(false);
    requests.finishWrite();
    expect(during()).toBe(false);
    expect(requests.read()()).toBe(true);
    expect(requests.startWrite()).toBe(true);
  });
});
