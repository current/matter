import type { MessageId } from "@t3tools/contracts/baseSchemas";
import { matterBotMainThreadId } from "@t3tools/contracts/matterNativeBots";
import {
  isMatterBotDirectChat,
  OrchestrationV2AppThreadJson,
  OrchestrationV2ConversationMessageJson,
  OrchestrationV2RunAttemptJson,
  OrchestrationV2RunJson,
  OrchestrationV2TurnItemJson,
} from "@t3tools/contracts/orchestrationV2";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import { routineColumns, watchTarget } from "./MatterBotDatabase.ts";

const decodeThread = Schema.decodeUnknownOption(
  Schema.fromJsonString(OrchestrationV2AppThreadJson),
);
const decodeRun = Schema.decodeUnknownOption(Schema.fromJsonString(OrchestrationV2RunJson));
const decodeAttempt = Schema.decodeUnknownOption(
  Schema.fromJsonString(OrchestrationV2RunAttemptJson),
);
const decodeMessage = Schema.decodeUnknownOption(
  Schema.fromJsonString(OrchestrationV2ConversationMessageJson),
);
const decodeItem = Schema.decodeUnknownOption(Schema.fromJsonString(OrchestrationV2TurnItemJson));

export const readWatchReplySource = Effect.fn("MatterWatchTurns.readReplySource")(function* (
  sql: SqlClient.SqlClient,
  task: ScheduledTask,
  messageId: MessageId,
): Effect.fn.Return<string | null, SqlError.SqlError> {
  const { botId, threadId, matterTrigger: trigger } = task;
  const problem = task.matterWatch?.lastProblem;
  if (
    !botId ||
    threadId !== matterBotMainThreadId(botId) ||
    task.schedule.type !== "interval" ||
    (trigger?.type !== "watch" && trigger?.type !== "gmail") ||
    task.matterInputs?.invalid ||
    task.matterInputs?.files.length ||
    !problem?.runId ||
    problem.messageId !== messageId ||
    problem.threadId !== threadId ||
    (problem.status !== "failed" && problem.status !== "interrupted")
  )
    return null;

  const { startedAt, runId, status } = problem;
  const started = Date.parse(startedAt);
  const key = ["manual", "scheduled"]
    .map((kind) => `${task.id}:${started}:${kind}`)
    .find((fire) => messageId === `scheduled-task-message:${fire}`);
  if (!key || !Number.isFinite(started) || started < Date.parse(task.createdAt)) return null;

  const resumePrefix = `limit-resume:${threadId}:${runId}`;
  // One snapshot, including every attempt and user input. Filtering by message or attempt
  // before counting would hide steers. A queue entry can fail before acquiring a timeline item.
  const rows = yield* sql<{
    thread: string;
    run: string;
    attempt: string;
    original: string;
    consistent: number;
    item: string | null;
  }>`WITH binding AS (
      SELECT task_id,thread_id,project_id,created_at,${routineColumns(sql)}
      FROM scheduled_tasks WHERE task_id=${task.id}
    )
    SELECT h.payload_json AS thread, r.payload_json AS run, a.payload_json AS attempt,
      e.payload_json AS original, i.payload_json AS item,
      m.role='user' AND m.message_id=w.message_id AND m.payload_json=e.payload_json AND m.streaming=0
        AND m.node_id=a.root_node_id AND m.created_at=m.updated_at AND m.created_at=r.requested_at
        AND a.root_node_id=json_extract(r.payload_json,'$.rootNodeId')
        AND a.attempt_id=json_extract(r.payload_json,'$.activeAttemptId')
        AND a.status=r.status AND a.attempt_ordinal=1
        AND (i.turn_item_id IS NULL OR (i.thread_id=r.thread_id AND i.status='completed')) AS consistent
    FROM matter_routine_watch_turns w
    JOIN binding s USING(task_id,thread_id,project_id)
    JOIN matter_routine_watch v USING(task_id)
    JOIN orchestration_command_receipts c ON c.command_id=w.command_id
    JOIN orchestration_events e ON e.command_id=c.command_id AND e.event_type='message.updated'
    JOIN orchestration_v2_projection_threads h ON h.thread_id=w.thread_id AND h.project_id=w.project_id
    JOIN orchestration_v2_projection_runs r ON r.run_id=w.run_id AND r.thread_id=w.thread_id
    JOIN orchestration_v2_projection_run_attempts a ON a.run_id=r.run_id
    JOIN orchestration_v2_projection_messages m ON m.run_id=r.run_id AND m.role<>'assistant'
    LEFT JOIN orchestration_v2_projection_turn_items i ON i.run_id=r.run_id AND i.type='user_message'
    WHERE w.message_id=${messageId} AND w.command_id=${`scheduled-task:${key}`}
      AND w.task_id=${task.id} AND w.bot_id=${botId} AND w.thread_id=${threadId}
      AND w.project_id=${task.projectId} AND s.created_at=${task.createdAt}
      AND v.target=${watchTarget(trigger, botId)} AND v.checked_at>=w.started_at
      AND s.matter_bot_id=w.bot_id AND json_extract(s.matter_trigger_json,'$.type')=${trigger.type}
      AND json_extract(s.matter_watch_problem,'$.messageId')=w.message_id
      AND w.started_at=${startedAt} AND w.run_id=${runId} AND w.status=${status} AND julianday(w.settled_at) IS NOT NULL
      AND c.status='accepted' AND c.command_type='message.dispatch' AND c.error IS NULL
      AND c.aggregate_kind='thread' AND c.aggregate_id=w.thread_id
      AND e.application_event_version=2 AND e.aggregate_kind='thread' AND e.stream_id=w.thread_id
      AND e.actor_kind='server' AND e.sequence<=c.result_sequence
      AND CASE WHEN json_valid(e.metadata_json) THEN json_extract(e.metadata_json,'$.runId')=w.run_id ELSE 0 END
      AND c.result_sequence=(SELECT MAX(sequence) FROM orchestration_events WHERE command_id=c.command_id)
      AND NOT EXISTS (SELECT 1 FROM orchestration_events other WHERE other.command_id=c.command_id
        AND other.event_type='message.updated' AND other.sequence<>e.sequence)
      AND h.deleted_at IS NULL AND h.archived_at IS NULL
      AND r.status=w.status AND r.completed_at IS NOT NULL AND json_valid(r.payload_json)
      AND a.thread_id=r.thread_id AND m.thread_id=r.thread_id
      AND NOT EXISTS (SELECT 1 FROM matter_bot_turns WHERE run_id=w.run_id AND bot_id<>w.bot_id)
      AND NOT EXISTS (SELECT 1 FROM orchestration_v2_projection_messages successor
        WHERE +successor.thread_id=w.thread_id AND (
          successor.message_id IN (${`message:restart-continuation:${runId}`},${`limit-switch:${threadId}:${runId}`}) OR
          (successor.message_id>=${resumePrefix + ":"} AND successor.message_id<${resumePrefix + ";"})))
      AND NOT EXISTS (SELECT 1 FROM orchestration_v2_projection_runs child
        WHERE child.thread_id=w.thread_id AND child.run_id<>w.run_id AND CASE WHEN json_valid(child.payload_json) THEN
          json_extract(child.payload_json,'$.userMessageId')=w.message_id OR
          w.run_id IN (json_extract(child.payload_json,'$.manualContinuationOfRunId'),
            json_extract(child.payload_json,'$.usageLimitContinuationOfRunId'),
            json_extract(child.payload_json,'$.restartContinuationOfRunId'),
            json_extract(child.payload_json,'$.steerWhenReadyRunId')) ELSE 1 END)
      -- The usage worker can switch accounts before a limitRecovery record exists.
      AND NOT EXISTS (SELECT 1 FROM orchestration_v2_projection_turn_items x WHERE x.run_id=w.run_id AND (
        (x.type='error' AND (json_extract(x.payload_json,'$.failure.class')='usage_limit'
          OR json_type(x.payload_json,'$.retry') IS NOT NULL)) OR
        (x.type='user_input_request' AND json_type(x.payload_json,'$.questionAnswer') IS NOT NULL) OR
        (x.type='secret_request' AND json_extract(x.payload_json,'$.secretStatus')='saved')))
      AND NOT EXISTS (SELECT 1 FROM orchestration_v2_projection_nodes n
        JOIN orchestration_v2_projection_runtime_requests q ON q.node_id=n.node_id
        WHERE n.run_id=w.run_id AND q.thread_id=w.thread_id AND (json_type(q.payload_json,'$.answers') IS NOT NULL
          OR json_type(q.payload_json,'$.feedback') IS NOT NULL OR json_type(q.payload_json,'$.decision') IS NOT NULL))
      AND NOT EXISTS (
        SELECT COUNT(*) FROM orchestration_v2_effect_outbox o
        WHERE o.thread_id=w.thread_id AND o.effect_type IN ('provider-runtime.continue','provider-turn.start','provider-turn.restart')
          AND (o.effect_id=${`effect:restart-continuation:${runId}`} OR o.command_id=${`command:restart-resend:${runId}`}
            OR w.run_id IN (json_extract(o.payload_json,'$.sourceRunId'),json_extract(o.payload_json,'$.runId')))
        HAVING COUNT(*)>1 OR MAX(o.effect_type<>'provider-turn.start' OR o.status IN ('pending','running')
          OR o.attempt_count>1 OR o.command_id=${`command:restart-resend:${runId}`})
      )
    LIMIT 2`;
  const [row] = rows;
  if (!row || rows.length !== 1 || row.consistent !== 1) return null;

  const thread = Option.getOrUndefined(decodeThread(row.thread));
  if (
    !thread ||
    thread.id !== threadId ||
    thread.projectId !== task.projectId ||
    !isMatterBotDirectChat(thread, threadId) ||
    thread.handoff?.state === "departing" ||
    thread.limitRecovery?.runId === runId
  )
    return null;

  const run = Option.getOrUndefined(decodeRun(row.run));
  const attempt = Option.getOrUndefined(decodeAttempt(row.attempt));
  if (
    !run ||
    run.id !== runId ||
    run.threadId !== threadId ||
    run.userMessageId !== messageId ||
    run.status !== status ||
    !run.completedAt ||
    run.unattended ||
    run.delegatedTaskId ||
    run.delegatedCompletion?.delivery ||
    run.steerWhenReadyRunId ||
    run.sourcePlanRef ||
    run.workspacePreparation ||
    run.outputSchema ||
    run.manualContinuationOfRunId ||
    run.usageLimitContinuationOfRunId ||
    run.restartContinuationOfRunId ||
    !attempt ||
    attempt.runId !== runId ||
    attempt.id !== run.activeAttemptId ||
    attempt.rootNodeId !== run.rootNodeId ||
    attempt.attemptOrdinal !== 1 ||
    attempt.reason !== "initial" ||
    attempt.status !== status ||
    !attempt.completedAt
  )
    return null;

  const message = Option.getOrUndefined(decodeMessage(row.original));
  if (
    !message ||
    message.id !== messageId ||
    message.threadId !== threadId ||
    message.runId !== runId ||
    message.scheduledTaskId !== task.id ||
    message.nodeId !== run.rootNodeId ||
    message.role !== "user" ||
    message.createdBy !== task.createdBy ||
    message.creationSource !== task.creationSource ||
    message.streaming ||
    !message.text.trim() ||
    !DateTime.Equivalence(message.createdAt, message.updatedAt) ||
    !DateTime.Equivalence(message.createdAt, run.requestedAt) ||
    DateTime.toEpochMillis(message.createdAt) < started ||
    message.attachments.length ||
    message.context ||
    message.senderThreadId ||
    message.linkedSender ||
    message.workflowScript ||
    message.idleCompaction ||
    message.delegatedCompletion ||
    message.notification
  )
    return null;

  if (row.item === null) return run.startedAt === null ? message.text : null;
  const item = Option.getOrUndefined(decodeItem(row.item));
  if (
    !item ||
    item.type !== "user_message" ||
    item.threadId !== threadId ||
    item.runId !== runId ||
    item.messageId !== messageId ||
    item.scheduledTaskId !== task.id ||
    item.createdBy !== message.createdBy ||
    item.creationSource !== message.creationSource ||
    item.status !== "completed" ||
    item.steerUnread ||
    (item.inputIntent !== "turn_start" && item.inputIntent !== "queued_turn") ||
    item.text !== message.text ||
    item.attachments.length ||
    item.context ||
    item.senderThreadId ||
    item.linkedSender ||
    item.workflowScript ||
    item.idleCompaction
  )
    return null;
  return message.text;
});
