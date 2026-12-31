import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  MatterBotReactions,
  MatterRoomReactions,
  type MatterBotReactionRequest,
  type MatterRoomReactionRequest,
  type MatterMessageReaction,
} from "@t3tools/contracts/matterBotReactions";
import * as Schema from "effect/Schema";

export type ReactionTarget = { botId: string; threadId: ThreadId } | { roomId: string };
export type ReactionChange = Pick<MatterBotReactionRequest, "messageId" | "emoji" | "on">;

export function reactionRequest(
  environmentId: EnvironmentId,
  target: ReactionTarget,
  change?: ReactionChange,
) {
  if ("roomId" in target) {
    if (!change) throw new TypeError("Room reactions come from room detail");
    const { roomId } = target;
    return {
      method: "POST" as const,
      path: `/api/mattr/native-bot-rooms/${encodeURIComponent(roomId)}/reactions`,
      body: { environmentId, roomId, ...change } satisfies MatterRoomReactionRequest,
    };
  }
  const path = `/api/mattr/native-bots/${encodeURIComponent(target.botId)}/reactions`;
  const { threadId } = target;
  return change
    ? {
        method: "POST" as const,
        path,
        body: { environmentId, threadId, ...change } satisfies MatterBotReactionRequest,
      }
    : { method: "GET" as const, path: `${path}?threadId=${encodeURIComponent(threadId)}` };
}

const isDirect = Schema.is(MatterBotReactions);
const isRoom = Schema.is(MatterRoomReactions);

export function checkedReactions(
  environmentId: EnvironmentId,
  target: ReactionTarget,
  value: unknown,
  change?: ReactionChange,
) {
  const page =
    "roomId" in target
      ? isRoom(value) && value.roomId === target.roomId
        ? value
        : null
      : isDirect(value) && value.botId === target.botId && value.threadId === target.threadId
        ? value
        : null;
  if (!page || page.environmentId !== environmentId)
    throw new TypeError("Unexpected reaction destination");
  if (
    change &&
    page.reactions.some(
      (r) => r.messageId === change.messageId && r.emoji === change.emoji && r.mine,
    ) !== change.on
  )
    throw new TypeError("Reaction was not saved");
  return page;
}

export function reactionsByMessage(items: readonly MatterMessageReaction[]) {
  const grouped = new Map<string, MatterMessageReaction[]>();
  for (const item of items) {
    const group = grouped.get(item.messageId);
    if (group) group.push(item);
    else grouped.set(item.messageId, [item]);
  }
  return grouped;
}

// Both writes and reads return the entire conversation. A read started before a write
// finished cannot replace its receipt, even when the read itself finishes later.
export function reactionRequests() {
  let revision = 0;
  let saving = false;
  return {
    read() {
      const id = ++revision;
      return () => !saving && id === revision;
    },
    startWrite() {
      if (saving) return false;
      saving = true;
      return true;
    },
    finishWrite() {
      revision++;
      saving = false;
    },
  };
}
