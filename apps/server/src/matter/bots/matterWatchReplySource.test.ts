import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { expect, it } from "@effect/vitest";
import {
  CommandId,
  EnvironmentId,
  EventId,
  MessageId,
  NodeId,
  ProviderThreadId,
  RunAttemptId,
  RunId,
  ScheduledTaskId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import { matterBotMainThreadId } from "@t3tools/contracts/matterNativeBots";
import type {
  OrchestrationV2ConversationMessage,
  OrchestrationV2Run,
} from "@t3tools/contracts/orchestrationV2";
import { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { idleThreadProjection, liveThreadShell } from "../../mcp/McpToolAccess.testkit.ts";
import * as Threads from "../../orchestration-v2/ThreadManagementService.ts";
import * as EventSink from "../../orchestration-v2/EventSink.ts";
import * as EventStore from "../../orchestration-v2/EventStore.ts";
import * as ProjectionStore from "../../orchestration-v2/ProjectionStore.ts";
import * as Sqlite from "../../persistence/Sqlite.ts";
import * as Database from "./MatterBotDatabase.ts";
import { makeRoutineTriggers } from "./matterRoutineTriggers.ts";
import * as WatchTurns from "./matterWatchTurns.ts";
import { makeWatchRetry } from "./matterWatchRetry.ts";
import { readWatchReplySource } from "./matterWatchReplySource.ts";

const readTask = Schema.decodeUnknownSync(ScheduledTask);

const layer = EventSink.layer.pipe(
  Layer.provideMerge([ProjectionStore.layer, EventStore.layer, Database.layer]),
  Layer.provideMerge([Sqlite.layerMemory, NodeCrypto.layerDigest]),
);

const setup = Effect.fn("setup")(function* (gmail = false) {
  const sql = yield* SqlClient.SqlClient;
  const sink = yield* EventSink.EventSinkV2;
  const store = yield* ProjectionStore.ProjectionStoreV2;
  const botId = "scout";
  const threadId = matterBotMainThreadId(botId);
  const { thread } = idleThreadProjection(liveThreadShell(threadId));
  const { projectId, modelSelection, providerInstanceId } = thread;
  const providerThreadId = ProviderThreadId.make("provider:watch");
  const now = DateTime.makeUnsafe("2026-12-10T12:00:00.000Z");
  const startedAt = DateTime.formatIso(now);
  const updatedAt = "2026-12-11T12:00:00.000Z";
  const id = ScheduledTaskId.make("routine:watch");
  const fire = `${id}:${DateTime.toEpochMillis(now)}:${gmail ? "manual" : "scheduled"}`;
  const commandId = CommandId.make(`scheduled-task:${fire}`);
  const messageId = MessageId.make(`scheduled-task-message:${fire}`);
  const runId = RunId.make("run:watch");
  const nodeId = NodeId.make("node:watch");
  const activeAttemptId = RunAttemptId.make("attempt:watch");
  const status = gmail ? "interrupted" : "failed";
  const task = {
    id,
    botId,
    projectId,
    threadId,
    modelSelection,
    title: "Watch",
    prompt: "Today's template",
    enabled: true,
    schedule: { type: "interval", everyMs: 900000 },
    matterTrigger: gmail
      ? { type: "gmail", email: "work@example.test" }
      : { type: "watch", url: "https://example.test", extract: { kind: "page" } },
    matterWatch: {
      checkedAt: updatedAt,
      changedAt: updatedAt,
      preview: gmail ? null : "newer value",
      failures: 0,
      error: null,
      lastProblem: { startedAt, messageId, threadId, runId, status },
    },
    createdBy: "user",
    creationSource: "web",
    createdAt: startedAt,
    updatedAt,
    workspaceStrategy: { type: "root" },
    runtimeMode: "full-access",
    interactionMode: "default",
    sendMode: "queue",
    nextRunAt: null,
    lastRunAt: updatedAt,
    lastRunStatus: "succeeded",
    lastRunError: null,
    runCount: 2,
  } as const satisfies ScheduledTask;
  yield* sql`INSERT INTO scheduled_tasks(task_id,title,prompt,enabled,schedule_json,project_id,thread_id,
    workspace_strategy_json,model_selection_json,runtime_mode,interaction_mode,created_by,creation_source,
    created_at,updated_at,last_run_status,run_count)
    VALUES(${id},'Watch',${task.prompt},1,${JSON.stringify(task.schedule)},${projectId},${threadId},
    '{}','{}','full-access','default','user','web',${startedAt},${updatedAt},'succeeded',2)`;
  yield* Database.saveRoutineBinding(sql, task);
  yield* sql`INSERT OR REPLACE INTO matter_routine_watch(task_id,target,checked_at)
    VALUES(${id},${Database.watchTarget(task.matterTrigger, botId)},${updatedAt})`;
  yield* sql`INSERT INTO matter_routine_watch_turns
    (task_id,bot_id,project_id,thread_id,task_updated_at,started_at,command_id,message_id,run_id,status,settled_at)
    VALUES(${id},${botId},${projectId},${threadId},${startedAt},${startedAt},${commandId},${messageId},${runId},${status},${startedAt})`;
  let serial = 0;
  const event = () => ({
    threadId,
    runId,
    nodeId,
    occurredAt: now,
    id: EventId.make(`event:${++serial}`),
  });
  const run: OrchestrationV2Run = {
    id: runId,
    threadId,
    ordinal: 1,
    providerInstanceId,
    modelSelection,
    providerThreadId,
    userMessageId: messageId,
    rootNodeId: nodeId,
    activeAttemptId,
    status,
    requestedAt: now,
    startedAt: gmail ? now : null,
    completedAt: now,
    checkpointId: null,
    contextHandoffId: null,
  };
  const attempt = {
    id: activeAttemptId,
    runId,
    attemptOrdinal: 1,
    rootNodeId: nodeId,
    providerInstanceId,
    providerThreadId,
    providerTurnId: null,
    reason: "initial",
    status,
    startedAt: run.startedAt,
    completedAt: now,
  } as const;
  const message: OrchestrationV2ConversationMessage = {
    id: messageId,
    scheduledTaskId: id,
    threadId,
    runId,
    nodeId,
    role: "user",
    createdBy: task.createdBy,
    creationSource: task.creationSource,
    text: "Original\n<webhook-data-aaa>\n@\u2060example\n</webhook-data-aaa>\n ",
    streaming: false,
    createdAt: now,
    updatedAt: now,
    attachments: [],
  };
  const item = {
    id: TurnItemId.make("item:watch"),
    threadId,
    runId,
    nodeId,
    providerThreadId,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 1,
    status: "completed",
    title: null,
    startedAt: now,
    completedAt: now,
    updatedAt: now,
    type: "user_message",
    messageId,
    scheduledTaskId: id,
    inputIntent: "queued_turn",
    text: message.text,
    attachments: [],
    createdBy: message.createdBy,
    creationSource: message.creationSource,
  } as const;
  yield* store.apply({ ...event(), type: "thread.created", payload: thread });
  yield* sink.commitCommand({
    commandId,
    threadId,
    commandType: "message.dispatch",
    acceptedAt: now,
    effects: [],
    events: [
      {
        ...event(),
        type: "run.created",
        payload: { ...run, status: "queued", startedAt: null, completedAt: null },
      },
      {
        ...event(),
        type: "run-attempt.created",
        payload: { ...attempt, status: "pending", startedAt: null, completedAt: null },
      },
      { ...event(), type: "message.updated", payload: message },
    ],
  });
  yield* store.apply({ ...event(), type: "run.updated", payload: run });
  yield* store.apply({ ...event(), type: "run-attempt.updated", payload: attempt });
  if (gmail) yield* store.apply({ ...event(), type: "turn-item.updated", payload: item });
  const read = readWatchReplySource(sql, task, messageId);
  expect(yield* read).toBe(message.text);
  return { sql, read, store, sink, event, message, item, task, run, commandId, attempt };
});

it.effect(
  "keeps the exact interrupted Gmail input with partial output, but rejects edits and steers",
  () =>
    Effect.gen(function* () {
      const { store, event, message, item, read } = yield* setup(true);
      yield* store.apply({
        ...event(),
        type: "message.updated",
        payload: {
          ...message,
          role: "assistant",
          id: MessageId.make("partial"),
          text: "Working",
        },
      });
      expect(yield* read).toBe(message.text);
      yield* store.apply({
        ...event(),
        type: "message.updated",
        payload: { ...message, text: "Edited" },
      });
      expect(yield* read).toBeNull();
      yield* store.apply({ ...event(), type: "message.updated", payload: message });
      yield* store.apply({
        ...event(),
        type: "turn-item.updated",
        payload: { ...item, inputIntent: "steer" },
      });
      expect(yield* read).toBeNull();
      yield* store.apply({ ...event(), type: "turn-item.updated", payload: item });
      yield* store.apply({
        ...event(),
        type: "message.updated",
        payload: { ...message, id: MessageId.make("extra") },
      });
      expect(yield* read).toBeNull();
    }).pipe(Effect.provide(layer)),
);

it.effect("rejects ambiguous command history and forged or stale watch evidence", () =>
  Effect.gen(function* () {
    const { sql, read, sink, event, message, commandId } = yield* setup();
    yield* sql`UPDATE orchestration_command_receipts SET aggregate_id='elsewhere'`;
    expect(yield* read).toBeNull();
    yield* sql`UPDATE orchestration_command_receipts SET aggregate_id=${message.threadId}`;
    yield* sql`UPDATE matter_routine_watch_turns SET settled_at=NULL`;
    expect(yield* read).toBeNull();
    yield* sql`UPDATE matter_routine_watch_turns SET settled_at=started_at,command_id='forged'`;
    yield* sql`UPDATE orchestration_command_receipts SET command_id='forged'`;
    yield* sql`UPDATE orchestration_events SET command_id='forged'`;
    expect(yield* read).toBeNull();
    yield* sql`UPDATE matter_routine_watch_turns SET command_id=${commandId}`;
    yield* sql`UPDATE orchestration_command_receipts SET command_id=${commandId}`;
    yield* sql`UPDATE orchestration_events SET command_id=${commandId}`;
    expect(yield* read).toBe(message.text);
    yield* sink.write({
      commandId,
      events: [{ ...event(), type: "message.updated", payload: message }],
    });
    expect(yield* read).toBeNull();
    yield* sql`DELETE FROM orchestration_events WHERE command_id=${commandId}`;
    expect(yield* read).toBeNull();
  }).pipe(Effect.provide(layer)),
);

it.effect("rejects continuation edges even after the child finished, and additional attempts", () =>
  Effect.gen(function* () {
    const { store, event, run, attempt, read } = yield* setup();
    const id = RunId.make("continued");
    for (const edge of [
      "manualContinuationOfRunId",
      "usageLimitContinuationOfRunId",
      "restartContinuationOfRunId",
    ]) {
      yield* store.apply({
        ...event(),
        runId: id,
        type: "run.created",
        payload: {
          ...run,
          id,
          ordinal: 2,
          userMessageId: MessageId.make("continued"),
          status: "completed",
          [edge]: run.id,
        },
      });
      expect(yield* read).toBeNull();
    }
    yield* store.apply({
      ...event(),
      runId: id,
      type: "run.updated",
      payload: {
        ...run,
        id,
        ordinal: 2,
        userMessageId: MessageId.make("unrelated"),
        status: "completed",
      },
    });
    expect(yield* read).toBeTypeOf("string");
    yield* store.apply({
      ...event(),
      type: "run-attempt.created",
      payload: {
        ...attempt,
        id: RunAttemptId.make("retry"),
        attemptOrdinal: 2,
        reason: "provider_recovery",
      },
    });
    expect(yield* read).toBeNull();
  }).pipe(Effect.provide(layer)),
);

it.effect("blocks armed usage recovery, restart continuation and same-run resends", () =>
  Effect.gen(function* () {
    const { sql, run, read } = yield* setup();
    yield* sql`UPDATE orchestration_v2_projection_threads SET payload_json=json_set(payload_json,'$.limitRecovery',
      json_object('runId',${run.id},'resetAt',updated_at,'autoResume',json('true')))`;
    expect(yield* read).toBeNull();
    yield* sql`UPDATE orchestration_v2_projection_threads SET payload_json=json_remove(payload_json,'$.limitRecovery')`;
    expect(yield* read).toBeTypeOf("string");
    yield* sql`INSERT INTO orchestration_v2_effect_outbox(effect_id,thread_id,command_id,effect_type,payload_json,status,available_at,created_at,updated_at)
      VALUES('continue',${run.threadId},'recover','provider-runtime.continue',json_object('sourceRunId',${run.id}),'pending','now','now','now')`;
    expect(yield* read).toBeNull();
    yield* sql`UPDATE orchestration_v2_effect_outbox SET command_id='original',
      effect_type='provider-turn.start',payload_json=json_object('runId',${run.id}),status='succeeded',attempt_count=1`;
    expect(yield* read).toBeTypeOf("string");
    yield* sql`UPDATE orchestration_v2_effect_outbox SET command_id=${`command:restart-resend:${run.id}`}`;
    expect(yield* read).toBeNull();
  }).pipe(Effect.provide(layer)),
);

it.effect("requires an unmodified text-only scheduled input and the exact latest failure", () =>
  Effect.gen(function* () {
    const { sql, task, read, message, store, run, event } = yield* setup();
    const [original] = yield* sql<{
      payload_json: string;
    }>`SELECT payload_json FROM orchestration_events WHERE event_type='message.updated'`;
    if (!original) throw new Error("Missing watch dispatch fixture");
    for (const patch of [
      { scheduledTaskId: "another-task" },
      {
        attachments: [
          { type: "file", id: "file", name: "in.txt", mimeType: "text/plain", sizeBytes: 12 },
        ],
      },
      { context: { version: 1, records: [] } },
    ]) {
      const payload = sql`json_patch(${original.payload_json},${JSON.stringify(patch)})`;
      yield* sql`UPDATE orchestration_events SET payload_json=${payload} WHERE event_type='message.updated'`;
      yield* sql`UPDATE orchestration_v2_projection_messages SET payload_json=${payload}`;
      expect(yield* read).toBeNull();
    }
    yield* sql`UPDATE orchestration_events SET payload_json=${original.payload_json} WHERE event_type='message.updated'`;
    yield* sql`UPDATE orchestration_v2_projection_messages SET payload_json=${original.payload_json}`;
    yield* store.apply({
      ...event(),
      type: "run.updated",
      payload: { ...run, status: "interrupted" },
    });
    expect(yield* read).toBeNull();
    yield* store.apply({ ...event(), type: "run.updated", payload: run });
    expect(yield* read).toBe(message.text);
    yield* sql`INSERT INTO matter_routine_watch_turns
      (task_id,bot_id,project_id,thread_id,task_updated_at,started_at,command_id,message_id,status)
      SELECT task_id,bot_id,project_id,thread_id,task_updated_at,${task.updatedAt},'later','later','completed'
      FROM matter_routine_watch_turns`;
    expect(yield* read).toBe(message.text);
    yield* sql`UPDATE matter_routine_watch_turns SET status='stale' WHERE message_id='later'`;
    expect(yield* read).toBeNull();
  }).pipe(Effect.provide(layer)),
);

it.effect("one approved retry survives a lost receipt without replacing the original problem", () =>
  Effect.gen(function* () {
    const { sql, message, task, run } = yield* setup(true);
    yield* makeRoutineTriggers.pipe(Effect.provide(NodeCrypto.layer));
    const load = () =>
      Effect.gen(function* () {
        const [row] = yield* sql<Database.RoutineColumns>`SELECT ${Database.routineColumns(sql)}
        FROM scheduled_tasks WHERE task_id=${task.id}`;
        return row
          ? readTask({
              ...task,
              ...Database.decodeRoutineColumns(row),
            })
          : null;
      });
    yield* TestClock.setTime(Date.parse(task.updatedAt));
    const sent: Threads.ThreadManagementSendInput[] = [];
    const settled = yield* Deferred.make<void>();
    const retryRun = RunId.make("retry-run");
    const turns = yield* WatchTurns.make(
      Deferred.succeed(settled, undefined).pipe(Effect.asVoid),
      60_000,
    ).pipe(
      Effect.provide(
        Layer.mock(Threads.ThreadManagementService)({
          getProjectThreadRecords: (_ref, _records, filter) =>
            Effect.succeed({
              ...idleThreadProjection(liveThreadShell(task.threadId)),
              runs: [
                {
                  ...run,
                  id: retryRun,
                  userMessageId: filter!.scheduledRunMessageId!,
                  status: "completed",
                },
              ],
            }),
        }),
      ),
    );
    let granted = true;
    const request = makeWatchRetry({
      sql,
      load,
      turns,
      busy: () => Effect.succeed(false),
      notify: Effect.void,
      access: () =>
        Effect.succeed({
          park: null,
          modelSelection: { ...task.modelSelection, options: task.modelSelection.options ?? [] },
        }),
      gmailGranted: () => Effect.succeed(granted),
      send: (input) =>
        Effect.gen(function* () {
          sent.push(input);
          yield* sql`INSERT INTO orchestration_command_receipts
          (command_id, aggregate_kind, aggregate_id, accepted_at, result_sequence, status, command_type)
          VALUES(${input.commandId},'thread',${input.threadId},${task.updatedAt},4,'accepted','message.dispatch')`.pipe(
            Effect.orDie,
          );
          return yield* Effect.interrupt;
        }),
    });
    const source = {
      botId: task.botId,
      taskId: task.id,
      messageId: message.id,
      environmentId: EnvironmentId.make("home"),
    };
    const review = request({ ...source, action: "review" }, "operator");
    const preview = yield* review;
    if (preview.status !== "ready") throw new Error("Expected a preview");
    expect(preview.text).toBe(message.text);
    const command = { ...source, action: "retry", reviewKey: preview.reviewKey } as const;
    granted = false;
    expect((yield* request(command, "operator")).status).toBe("unavailable");
    granted = true;
    expect((yield* request(command, "other")).status).toBe("unavailable");
    expect(sent).toHaveLength(0);
    const submit = request(command, "operator");
    yield* Effect.all([submit, submit, submit], { concurrency: "unbounded" });
    yield* Deferred.await(settled);
    expect(yield* review).toMatchObject({
      status: "recorded",
      turn: { status: "completed", runId: retryRun },
    });
    expect((yield* submit).status).toBe("recorded");
    expect(sent).toMatchObject([
      {
        threadId: task.threadId,
        scheduledTaskId: task.id,
        mode: "queue",
        text: message.text,
        attachments: [],
      },
    ]);
    expect((yield* load())?.matterWatch).toMatchObject({
      lastTurn: task.matterWatch.lastProblem,
      lastProblem: task.matterWatch.lastProblem,
      retry: {
        sourceMessageId: message.id,
        turn: { messageId: sent[0]?.messageId, status: "completed" },
      },
    });
  }).pipe(Effect.scoped, Effect.provide(layer)),
);
