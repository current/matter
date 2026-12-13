import * as Schema from "effect/Schema";

import { EnvironmentId, ThreadId } from "./baseSchemas.ts";

export const MATTER_REACTION_EMOJI = ["👍", "👎", "❤️", "😂", "🎉", "👀"] as const;
export const MatterReactionEmoji = Schema.Literals(MATTER_REACTION_EMOJI);
export type MatterReactionEmoji = typeof MatterReactionEmoji.Type;

const ReactionMessageId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512));
const RoomId = Schema.String.check(Schema.isUUID());

export const MatterMessageReaction = Schema.Struct({
  messageId: ReactionMessageId,
  emoji: MatterReactionEmoji,
  count: Schema.Int.check(Schema.isGreaterThan(0)),
  /** One participant per authenticated pairing. Never expose other clients' session IDs. */
  mine: Schema.Boolean,
});
export type MatterMessageReaction = typeof MatterMessageReaction.Type;

const change = {
  environmentId: EnvironmentId,
  messageId: ReactionMessageId,
  emoji: MatterReactionEmoji,
  on: Schema.Boolean,
};
export const MatterBotReactionRequest = Schema.Struct({ ...change, threadId: ThreadId });
export type MatterBotReactionRequest = typeof MatterBotReactionRequest.Type;
export const MatterRoomReactionRequest = Schema.Struct({ ...change, roomId: RoomId });
export type MatterRoomReactionRequest = typeof MatterRoomReactionRequest.Type;

const result = { environmentId: EnvironmentId, reactions: Schema.Array(MatterMessageReaction) };
export const MatterBotReactions = Schema.Struct({
  ...result,
  writable: Schema.Boolean,
  botId: Schema.String.check(Schema.isUUID()),
  threadId: ThreadId,
});
export type MatterBotReactions = typeof MatterBotReactions.Type;
export const MatterRoomReactions = Schema.Struct({ ...result, roomId: RoomId });
export type MatterRoomReactions = typeof MatterRoomReactions.Type;
