// oxlint-disable effecttsgo/node-builtin-import -- Keep only a fingerprint of the original room input during file preparation.
import * as NodeCrypto from "node:crypto";
import { CommandId, type TurnItemId } from "@t3tools/contracts/baseSchemas";
import { matterRoomThreadBinding } from "@t3tools/contracts/matterBotRooms";
import { matterBotMainThreadId } from "@t3tools/contracts/matterNativeBots";
import {
  isMatterBotDirectChat,
  isMatterRoomThread,
  OrchestrationV2AppThreadJson,
  OrchestrationV2ConversationMessageJson,
  OrchestrationV2RunJson,
  OrchestrationV2TurnItemJson,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2Run,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as EventSink from "../../orchestration-v2/EventSink.ts";
import { MatterBotError } from "./MatterBotStore.ts";

export type RoomFileTurn = {
  readonly botId: string;
  readonly run: OrchestrationV2Run;
  readonly artifactId: string;
  readonly version: number;
};

export type RoomFileProof = RoomFileTurn & {
  readonly inputDigest: string;
  readonly requestId: TurnItemId;
  readonly resultId: TurnItemId;
};

const forbidden = () => new MatterBotError({ reason: "forbidden" });
const storage = (cause: unknown) => new MatterBotError({ reason: "storage", cause });
const decodeThread = Schema.decodeUnknownEffect(
  Schema.fromJsonString(OrchestrationV2AppThreadJson),
);
const decodeRun = Schema.decodeUnknownEffect(Schema.fromJsonString(OrchestrationV2RunJson));
const decodeMessage = Schema.decodeUnknownEffect(
  Schema.fromJsonString(OrchestrationV2ConversationMessageJson),
);
const decodeItem = Schema.decodeUnknownEffect(Schema.fromJsonString(OrchestrationV2TurnItemJson));

function liveRoomRun(run: OrchestrationV2Run, botId: string) {
  return (
    (run.threadId === matterBotMainThreadId(botId) ||
      matterRoomThreadBinding(run.threadId)?.botId === botId) &&
    run.userMessageId.startsWith("matter-room:") &&
    (run.status === "running" || run.status === "waiting") &&
    run.completedAt === null &&
    run.activeAttemptId !== null &&
    run.providerThreadId !== null &&
    !run.unattended &&
    !run.delegatedTaskId &&
    !run.delegatedCompletion &&
    !run.steerWhenReadyRunId &&
    !run.restartContinuationOfRunId &&
    !run.manualContinuationOfRunId &&
    !run.usageLimitContinuationOfRunId
  );
}

function roomInput(
  run: OrchestrationV2Run,
  input:
    | OrchestrationV2ConversationMessage
    | Extract<OrchestrationV2TurnItem, { type: "user_message" }>,
) {
  if (
    input.threadId !== run.threadId ||
    input.runId !== run.id ||
    input.createdBy !== "system" ||
    input.creationSource !== "server" ||
    input.scheduledTaskId ||
    input.senderThreadId ||
    input.linkedSender ||
    input.idleCompaction ||
    input.workflowScript ||
    input.context ||
    ("role" in input
      ? input.role !== "user" ||
        input.id !== run.userMessageId ||
        input.streaming ||
        input.delegatedCompletion ||
        input.notification
      : input.messageId !== run.userMessageId ||
        input.status !== "completed" ||
        input.steerUnread ||
        (input.inputIntent !== "turn_start" && input.inputIntent !== "queued_turn"))
  )
    return;
  return NodeCrypto.createHash("sha256")
    .update(JSON.stringify([input.text, input.attachments.map((file) => file.id)]))
    .digest("hex");
}

export const captureRoomFileTurn = Effect.fn("MatterBotRooms.captureRoomFileTurn")(function* (
  input: RoomFileTurn,
): Effect.fn.Return<
  RoomFileProof,
  MatterBotError,
  EventSink.EventSinkV2 | IdAllocator.IdAllocatorV2
> {
  const { run } = input;
  if (!liveRoomRun(run, input.botId)) return yield* forbidden();
  const sink = yield* EventSink.EventSinkV2;
  const ids = yield* IdAllocator.IdAllocatorV2;
  const commandId = CommandId.make(run.userMessageId);
  const events = yield* sink
    .readByCommandId({ commandId })
    .pipe(Stream.runCollect, Effect.mapError(storage));
  const messages = events.flatMap(({ event }) =>
    event.type === "message.updated" && event.payload.role === "user" ? [event] : [],
  );
  const [original] = messages;
  if (
    messages.length !== 1 ||
    !original ||
    original.threadId !== run.threadId ||
    original.runId !== run.id
  )
    return yield* forbidden();
  const inputDigest = roomInput(run, original.payload);
  if (!inputDigest) return yield* forbidden();
  return {
    ...input,
    inputDigest,
    requestId: ids.derive.runSignalTurnItem({ runId: run.id, signal: "interrupt-request" }),
    resultId: ids.derive.runSignalTurnItem({ runId: run.id, signal: "interrupt-result" }),
  };
});

export const verifyRoomFileTurn = Effect.fn("MatterBotRooms.verifyRoomFileTurn")(function* (
  proof: RoomFileProof,
): Effect.fn.Return<void, MatterBotError, SqlClient.SqlClient> {
  const sql = yield* SqlClient.SqlClient;
  const { run, botId, artifactId, version } = proof;
  // Join all user inputs before checking their IDs. A second row in either projection is a steer.
  const mainId = matterBotMainThreadId(botId);
  const binding = matterRoomThreadBinding(run.threadId);
  const rows = yield* sql<{
    thread: string;
    main: string;
    current: string;
    message: string;
    item: string;
  }>`
    SELECT t.payload_json AS thread, b.payload_json AS main, r.payload_json AS current, m.payload_json AS message, i.payload_json AS item
    FROM orchestration_v2_projection_runs r
    JOIN orchestration_v2_projection_threads t ON t.thread_id=r.thread_id
    JOIN orchestration_v2_projection_threads b ON b.thread_id=${mainId}
      AND b.archived_at IS NULL AND b.deleted_at IS NULL
    JOIN orchestration_v2_projection_run_attempts p ON p.run_id=r.run_id AND p.thread_id=t.thread_id
      AND p.attempt_id=${run.activeAttemptId} AND p.status='running'
      AND p.provider_instance_id=r.provider_instance_id AND p.provider_thread_id=r.provider_thread_id
      AND json_extract(p.payload_json,'$.reason')<>'steering_restart'
      AND p.root_node_id=${run.rootNodeId} AND json_type(p.payload_json,'$.completedAt')='null'
    JOIN orchestration_v2_projection_messages m ON m.thread_id=t.thread_id AND m.run_id=r.run_id AND m.role='user'
    JOIN orchestration_v2_projection_turn_items i ON i.thread_id=t.thread_id AND i.run_id=r.run_id AND i.type='user_message'
    JOIN matter_bot_artifact_turns a ON a.run_id=r.run_id AND a.artifact_id=${artifactId} AND a.version=${version}
    JOIN matter_bot_artifacts h ON h.id=a.artifact_id AND h.bot_id=${botId} AND h.version=a.version
    JOIN matter_bot_artifact_versions v ON v.artifact_id=h.id AND v.version=h.version
    WHERE r.run_id=${run.id} AND r.thread_id=${run.threadId} AND r.status=${run.status} AND r.completed_at IS NULL
      AND t.archived_at IS NULL AND t.deleted_at IS NULL
      AND t.active_provider_thread_id=r.provider_thread_id AND t.provider_instance_id=r.provider_instance_id
      AND NOT EXISTS (SELECT 1 FROM orchestration_v2_projection_runs other
        WHERE other.thread_id=t.thread_id AND other.run_id<>r.run_id AND other.status IN ('preparing','starting','running','waiting'))
      AND NOT EXISTS (SELECT 1 FROM orchestration_v2_projection_turn_items
        WHERE thread_id=t.thread_id AND turn_item_id IN (${proof.requestId},${proof.resultId}))
    LIMIT 2`.pipe(Effect.mapError(storage));
  const [row] = rows;
  if (!row || rows.length !== 1) return yield* forbidden();
  const thread = yield* decodeThread(row.thread).pipe(Effect.mapError(storage));
  const main = binding ? yield* decodeThread(row.main).pipe(Effect.mapError(storage)) : thread;
  const current = yield* decodeRun(row.current).pipe(Effect.mapError(storage));
  const message = yield* decodeMessage(row.message).pipe(Effect.mapError(storage));
  const item = yield* decodeItem(row.item).pipe(Effect.mapError(storage));
  if (
    !liveRoomRun(current, botId) ||
    current.id !== run.id ||
    current.threadId !== run.threadId ||
    current.userMessageId !== run.userMessageId ||
    current.status !== run.status ||
    current.activeAttemptId !== run.activeAttemptId ||
    current.rootNodeId !== run.rootNodeId ||
    current.providerInstanceId !== run.providerInstanceId ||
    current.providerThreadId !== run.providerThreadId ||
    thread.id !== run.threadId ||
    main.id !== mainId ||
    !isMatterBotDirectChat(main, mainId) ||
    main.handoff?.state === "departing" ||
    (binding !== null &&
      (!isMatterRoomThread(thread, binding.roomId, botId) ||
        thread.projectId !== main.projectId)) ||
    thread.handoff?.state === "departing" ||
    thread.settledAt !== null ||
    thread.settledOverride === "settled" ||
    thread.activeProviderThreadId !== run.providerThreadId ||
    thread.providerInstanceId !== run.providerInstanceId ||
    roomInput(run, message) !== proof.inputDigest ||
    item.type !== "user_message" ||
    roomInput(run, item) !== proof.inputDigest
  )
    return yield* forbidden();
});
