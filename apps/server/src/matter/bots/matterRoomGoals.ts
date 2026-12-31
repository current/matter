import type {
  MatterBotRoomDeliveryState,
  MatterBotRoomGoal,
  MatterBotRoomGoalRequest,
} from "@t3tools/contracts/matterBotRooms";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";

interface Turn {
  readonly message_id: string;
  readonly bot_id: string;
  readonly coordinator: number;
  readonly waiting: number;
  readonly answer_id: string | null;
  readonly state: MatterBotRoomDeliveryState | "cancelling" | null;
}

function status(turns: readonly Turn[]): MatterBotRoomGoal[] {
  const lead = turns.find((turn) => turn.coordinator);
  if (!lead) return [];
  const contributors = turns.filter((turn) => !turn.coordinator);
  const answeredCount = contributors.filter((turn) => turn.answer_id !== null).length;
  const state = (): MatterBotRoomGoal["state"] => {
    if (lead.answer_id) return "answered";
    if (turns.some(({ state }) => state === "cancelled" || state === "cancelling"))
      return "stopped";
    if (lead.state === "pending" || lead.state === "dispatched") return "coordinating";
    return lead.waiting &&
      contributors.every((t) => t.answer_id || t.state === "pending" || t.state === "dispatched")
      ? "gathering"
      : "incomplete";
  };
  return [
    {
      messageId: lead.message_id,
      coordinatorId: lead.bot_id,
      contributorIds: contributors.map((turn) => turn.bot_id),
      answeredCount,
      state: state(),
      answerId: lead.answer_id,
    },
  ];
}

// The chosen members and their posted answers are fixed by id. Neither a mention nor an
// unrelated post between their replies can add a participant or enter the coordinator's input.
export function roomGoals(sql: SqlClient.SqlClient) {
  const recent = Effect.fn(function* (roomId: string) {
    const rows = yield* sql<Turn>`WITH latest AS (
      SELECT message_id FROM matter_bot_room_goal_turns WHERE room_id=${roomId} AND coordinator=1
      ORDER BY rowid DESC LIMIT 32)
      SELECT g.message_id,g.bot_id,g.coordinator,g.waiting,g.answer_id,d.state
      FROM latest JOIN matter_bot_room_goal_turns g USING(message_id)
      LEFT JOIN matter_bot_room_deliveries d ON d.message_id=g.message_id AND d.bot_id=g.bot_id
      WHERE g.room_id=${roomId} ORDER BY g.rowid`;
    return [...Map.groupBy(rows, (r) => r.message_id).values()].reverse().flatMap(status);
  });

  const record = Effect.fn(function* (
    roomId: string,
    messageId: string,
    goal: MatterBotRoomGoalRequest,
  ) {
    for (const botId of [goal.coordinatorId, ...goal.contributorIds]) {
      const lead = botId === goal.coordinatorId;
      yield* sql`INSERT INTO matter_bot_room_goal_turns
        (message_id,room_id,bot_id,coordinator,expected_revision,waiting)
        VALUES (${messageId},${roomId},${botId},${lead ? 1 : 0},${goal.expectedRevision},${lead && goal.contributorIds.length ? 1 : 0})`;
    }
  });
  const stopWaiting = (roomId: string) =>
    sql`UPDATE matter_bot_room_goal_turns SET waiting=0 WHERE waiting=1 AND room_id=${roomId}`;
  const rulesChanged = (rootId: string) =>
    sql`UPDATE matter_bot_room_goal_turns SET waiting=0 WHERE waiting=1 AND
      (room_id=${rootId} OR room_id IN (SELECT room_id FROM matter_bot_room_discussions WHERE root_id=${rootId}))`;

  const answered = Effect.fn(function* (messageId: string, botId: string, answerId: string) {
    const [updated] = yield* sql<{
      coordinator: number;
    }>`UPDATE matter_bot_room_goal_turns SET answer_id=${answerId}
      WHERE message_id=${messageId} AND bot_id=${botId} AND answer_id IS NULL RETURNING coordinator`;
    if (!updated || updated.coordinator) return null;
    // The last contribution and the one queued handoff commit together.
    const [lead] = yield* sql<{ bot_id: string }>`UPDATE matter_bot_room_goal_turns SET waiting=0
      WHERE message_id=${messageId} AND coordinator=1 AND waiting=1 AND NOT EXISTS
      (SELECT 1 FROM matter_bot_room_goal_turns WHERE message_id=${messageId} AND coordinator=0 AND answer_id IS NULL)
      RETURNING bot_id`;
    return lead?.bot_id ?? null;
  });

  const contributions = (roomId: string, messageId: string) =>
    sql<{
      seq: number;
      speaker: string;
      text: string;
    }>`SELECT m.seq,m.speaker,substr(m.text,1,2001) AS text
      FROM matter_bot_room_goal_turns g JOIN matter_bot_room_messages m ON m.id=g.answer_id
      AND m.room_id=g.room_id AND m.speaker=g.bot_id AND m.parent_id=g.message_id
      WHERE g.room_id=${roomId} AND g.message_id=${messageId} AND g.coordinator=0 ORDER BY g.rowid`;
  return { recent, record, stopWaiting, rulesChanged, answered, contributions };
}
