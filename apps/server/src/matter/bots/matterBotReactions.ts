// oxlint-disable effecttsgo/node-builtin-import -- Hash the pairing identifier synchronously within the SQLite transaction.
import * as NodeCrypto from "node:crypto";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  MatterMessageReaction,
  MatterReactionEmoji,
  MatterRoomReactionRequest,
} from "@t3tools/contracts/matterBotReactions";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import { MatterBotError } from "./MatterBotStore.ts";

type Conversation = { roomId: string } | { botId: string; threadId: ThreadId };
export type ReactionChange = Pick<MatterRoomReactionRequest, "messageId" | "emoji" | "on">;

const actor = (viewer: string) => NodeCrypto.createHash("sha256").update(viewer).digest("hex");

export function messageReactions(sql: SqlClient.SqlClient, scope: Conversation, viewer: string) {
  const room = "roomId" in scope;
  const owner = room ? "room" : scope.botId;
  const chat = room ? scope.roomId : scope.threadId;
  const user = actor(viewer);
  const visible = room
    ? sql`EXISTS(SELECT 1 FROM matter_bot_room_messages m
           WHERE m.id=r.message_id AND m.room_id=r.chat AND m.created_at=r.sent_at)`
    : sql`EXISTS(SELECT 1 FROM orchestration_v2_projection_messages m
           WHERE m.message_id=r.message_id AND m.thread_id=r.chat AND m.created_at=r.sent_at)`;
  // A rollback can remove a chat message. Never reattach its reactions to a reused ID.
  const read = sql<{ message_id: string; emoji: MatterReactionEmoji; total: number; mine: number }>`
    SELECT r.message_id, r.emoji, count(*) AS total, max(r.actor=${user}) AS mine
    FROM matter_bot_reactions r
    WHERE r.owner=${owner} AND r.chat=${chat} AND ${visible}
    GROUP BY r.message_id, r.emoji ORDER BY r.message_id,r.emoji
  `.pipe(
    Effect.map((rows): MatterMessageReaction[] =>
      rows.map((r) => ({
        messageId: r.message_id,
        emoji: r.emoji,
        count: r.total,
        mine: r.mine === 1,
      })),
    ),
  );
  const change = Effect.fn("MatterBotReactions.set")(function* ({
    messageId,
    emoji,
    on,
  }: ReactionChange) {
    const [message] = yield* room
      ? sql<{ created_at: string }>`SELECT created_at FROM matter_bot_room_messages
          WHERE id=${messageId} AND room_id=${chat}`
      : sql<{ created_at: string; reply: string | null }>`SELECT m.created_at,
          CASE WHEN m.role='assistant' AND EXISTS (SELECT 1 FROM orchestration_v2_projection_runs r
            WHERE r.run_id=m.run_id AND json_extract(r.payload_json,'$.channelOrigin') IS NULL)
            THEN substr(json_extract(m.payload_json,'$.text'),1,1600) END AS reply
          FROM orchestration_v2_projection_messages m
          WHERE m.message_id=${messageId} AND m.thread_id=${chat} AND m.streaming=0
          AND EXISTS(SELECT 1 FROM orchestration_v2_projection_turn_items t
            WHERE t.run_id=m.run_id AND t.thread_id=m.thread_id
              AND t.parent_item_id IS NULL AND t.status='completed'
              AND json_extract(t.payload_json,'$.messageId')=m.message_id
              AND ((m.role='user' AND t.type='user_message' AND json_extract(m.payload_json,'$.createdBy')='user')
                OR (m.role='assistant' AND t.type='assistant_message'
                  AND coalesce(json_extract(t.payload_json,'$.phase'),'final_answer')='final_answer')))`;
    if (!message) return yield* new MatterBotError({ reason: "not_found" });
    let reply: string | undefined;
    if (on) {
      const inserted =
        yield* sql`INSERT INTO matter_bot_reactions(owner,chat,message_id,emoji,actor,sent_at)
        VALUES(${owner},${chat},${messageId},${emoji},${user},${message.created_at})
        ON CONFLICT(owner,chat,message_id,emoji,actor) DO UPDATE SET sent_at=excluded.sent_at
          WHERE sent_at<>excluded.sent_at RETURNING message_id`;
      if (inserted.length && "reply" in message && typeof message.reply === "string")
        reply = message.reply;
    } else {
      yield* sql`DELETE FROM matter_bot_reactions WHERE owner=${owner} AND chat=${chat}
        AND message_id=${messageId} AND emoji=${emoji} AND actor=${user}`;
    }
    return { reactions: yield* read, reply };
  });
  return {
    read,
    change,
    set: (input: ReactionChange) => change(input).pipe(Effect.map((result) => result.reactions)),
  };
}
