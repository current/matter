import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  MatterRoutineEventTrigger,
  type MatterRoutineEventType,
} from "@t3tools/contracts/matterRoutineTriggers";
import type { OrchestrationV2StoredEvent } from "@t3tools/contracts/orchestrationV2";
import type { ThreadPullRequestLink } from "@t3tools/contracts/threadPullRequest";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as EventSink from "../../orchestration-v2/EventSink.ts";
import * as Threads from "../../orchestration-v2/ThreadManagementService.ts";
import * as ScheduledTaskService from "../../scheduledTasks/ScheduledTaskService.ts";
import * as Bots from "./MatterBotService.ts";

/** A run an event routine started never starts another, so two routines cannot ping-pong. */
const EVENT_RUN_MARKER = ":webhook:delivery:relay:matter-event:";
const CURSOR_EVERY = 500;
const INITIAL_RETRY_MS = 5_000;
const MAX_RETRY_MS = 60_000;

export interface MatterEvent {
  readonly type: MatterRoutineEventType;
  /** Stable per occurrence, so a replay after a restart is a duplicate. */
  readonly key: string;
  readonly threadId: ThreadId | null;
  /** The thread that caused it, which a routine running there ignores. */
  readonly sourceThreadId: ThreadId | null;
  readonly projectId: string | null;
  /** email.received: what a routine's From and subject filters read. */
  readonly email?: { readonly from: string; readonly subject: string };
  readonly payload: Record<string, unknown>;
}

interface EventRoutine {
  readonly taskId: string;
  readonly token: string;
  readonly threadId: string | null;
  readonly trigger: MatterRoutineEventTrigger;
}

const decodeTrigger = Schema.decodeUnknownOption(Schema.fromJsonString(MatterRoutineEventTrigger));
const Json = Schema.fromJsonString(Schema.Unknown);
const toJson = Schema.encodeSync(Json);
const fromJson = Schema.decodeUnknownOption(Json);

const contains = (text: string, part: string | undefined) =>
  part === undefined || text.toLowerCase().includes(part.toLowerCase());

/** Whether an event routine takes this event. */
export function routineMatches(routine: EventRoutine, event: MatterEvent): boolean {
  if (!routine.trigger.events.includes(event.type)) return false;
  // Mail reaches only the routines in the chat of the bot whose inbox got it.
  if (event.type === "email.received")
    return (
      event.email !== undefined &&
      routine.threadId !== null &&
      routine.threadId === event.threadId &&
      contains(event.email.from, routine.trigger.fromContains) &&
      contains(event.email.subject, routine.trigger.subjectContains)
    );
  if (routine.threadId !== null && routine.threadId === event.sourceThreadId) return false;
  if (routine.trigger.projectId !== null && routine.trigger.projectId !== event.projectId)
    return false;
  return true;
}

const pullRequestState = (link: ThreadPullRequestLink) => {
  const s = link.snapshot;
  return s
    ? {
        state: s.state,
        draft: s.isDraft,
        review: s.reviewDecision ?? null,
        checks: s.checksState ?? null,
        mergeability: s.mergeability ?? null,
      }
    : null;
};

const make = Effect.gen(function* () {
  const events = yield* EventSink.EventSinkV2;
  const tasks = yield* ScheduledTaskService.ScheduledTaskService;
  const threads = yield* Threads.ThreadManagementService;
  const bots = Option.getOrUndefined(yield* Effect.serviceOption(Bots.MatterBotService));
  const sql = yield* SqlClient.SqlClient;

  yield* sql`CREATE TABLE IF NOT EXISTS matter_routine_event_pending (
    task_id TEXT NOT NULL REFERENCES matter_routine_triggers(task_id) ON DELETE CASCADE,
    event_key TEXT NOT NULL, event_type TEXT NOT NULL, body TEXT NOT NULL,
    binding TEXT NOT NULL, due_at INTEGER NOT NULL, retry_ms INTEGER NOT NULL DEFAULT 0,
    busy INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(task_id,event_key))`;
  yield* sql`CREATE INDEX IF NOT EXISTS matter_routine_event_due ON matter_routine_event_pending(due_at)`;
  yield* sql`CREATE INDEX IF NOT EXISTS matter_routine_event_busy ON matter_routine_event_pending(task_id) WHERE busy=1`;
  const wake = yield* Queue.dropping<void>(1);

  // Pin the recipient and trigger across retries without copying credentials into the queue.
  const binding = sql`json_array(t.created_at, t.project_id, t.thread_id, r.trigger_json,
    (SELECT bot_id FROM matter_bot_routines WHERE task_id=t.task_id))`;
  const routines = Effect.gen(function* () {
    const rows = yield* sql<{
      task_id: string;
      webhook_token: string;
      thread_id: string | null;
      trigger_json: string;
      binding: string;
    }>`SELECT t.task_id, t.webhook_token, t.thread_id, r.trigger_json, ${binding} AS binding
       FROM scheduled_tasks t JOIN matter_routine_triggers r ON r.task_id = t.task_id
       WHERE t.enabled = 1 AND t.webhook_token IS NOT NULL
         AND json_valid(r.trigger_json) AND json_extract(r.trigger_json, '$.type') = 'event'`;
    return rows.flatMap((row) => {
      const trigger = decodeTrigger(row.trigger_json);
      return Option.isSome(trigger)
        ? [
            {
              taskId: row.task_id,
              token: row.webhook_token,
              binding: row.binding,
              threadId: row.thread_id,
              trigger: trigger.value,
            },
          ]
        : [];
    });
  });

  const threadInfo = Effect.fnUntraced(function* (threadId: ThreadId) {
    const shell = yield* threads.getThreadShell(threadId).pipe(Effect.orElseSucceed(() => null));
    if (
      !shell ||
      shell.lineage.relationshipToParent === "subagent" ||
      shell.lineage.sideChat ||
      shell.lineage.workflowStep
    )
      return null;
    return { id: shell.id, title: shell.title, projectId: shell.projectId };
  });

  const pullRequestEvents = Effect.fnUntraced(function* (
    threadId: ThreadId,
    links: ReadonlyArray<ThreadPullRequestLink>,
    sequence: number,
  ) {
    const found: MatterEvent[] = [];
    for (const link of links) {
      const state = pullRequestState(link);
      if (!state || link.source === "stack-dismissed") continue;
      const key = `${link.host}/${link.repository}#${link.number}`;
      const text = toJson(state);
      const [row] = yield* sql<{
        state: string;
      }>`SELECT state FROM matter_routine_pull_requests WHERE pr_key=${key}`;
      if (row?.state === text) continue;
      yield* sql`INSERT INTO matter_routine_pull_requests(pr_key,state) VALUES(${key},${text})
        ON CONFLICT(pr_key) DO UPDATE SET state=excluded.state`;
      // The first state seen (or the first after an unreadable snapshot) is the baseline.
      const previous = row && fromJson(row.state);
      if (!previous || Option.isNone(previous)) continue;
      const thread = yield* threadInfo(threadId);
      found.push({
        type: "pull_request.changed",
        key: `pr:${key}:${sequence}`,
        threadId,
        sourceThreadId: null,
        projectId: thread?.projectId ?? null,
        payload: {
          pullRequest: {
            repository: link.repository,
            number: link.number,
            url: link.url,
            title: link.snapshot?.title ?? null,
            watched: link.watch !== undefined,
            ...state,
            previous: previous.value,
          },
          ...(thread ? { thread } : {}),
        },
      });
    }
    return found;
  });

  /** The Matter events one stored event stands for. */
  const toEvents = Effect.fn("MatterRoutineEvents.toEvents")(function* (
    stored: OrchestrationV2StoredEvent,
  ) {
    const { event } = stored;
    switch (event.type) {
      case "run.updated": {
        const run = event.payload;
        const type =
          run.status === "completed"
            ? "thread.completed"
            : run.status === "failed"
              ? "thread.failed"
              : null;
        if (!type || run.userMessageId.includes(EVENT_RUN_MARKER)) return [];
        const thread = yield* threadInfo(event.threadId);
        if (!thread) return [];
        return [
          {
            type,
            key: `run:${run.id}:${type}`,
            threadId: event.threadId,
            sourceThreadId: event.threadId,
            projectId: thread.projectId,
            payload: { thread, run: { id: run.id, status: run.status } },
          } satisfies MatterEvent,
        ];
      }
      case "runtime-request.updated": {
        const request = event.payload;
        if (request.status !== "pending") return [];
        const thread = yield* threadInfo(event.threadId);
        if (!thread) return [];
        return [
          {
            type: "thread.needs_input",
            key: `request:${request.id}`,
            threadId: event.threadId,
            sourceThreadId: event.threadId,
            projectId: thread.projectId,
            payload: { thread, request: { id: request.id, kind: request.kind } },
          } satisfies MatterEvent,
        ];
      }
      case "message.updated": {
        const message = event.payload;
        if (message.role !== "user" || !message.senderThreadId || !bots) return [];
        const recipient = yield* bots
          .botForThread(event.threadId)
          .pipe(Effect.orElseSucceed(() => null));
        if (!recipient || recipient.mainThreadId !== event.threadId) return [];
        const sender = yield* bots
          .botForThread(message.senderThreadId)
          .pipe(Effect.orElseSucceed(() => null));
        if (!sender || sender.id === recipient.id) return [];
        // A bot without a configured project still receives messages in a project-backed chat.
        const thread = yield* threadInfo(event.threadId);
        return [
          {
            type: "bot.message",
            key: `message:${message.id}`,
            threadId: event.threadId,
            sourceThreadId: message.senderThreadId,
            projectId: thread?.projectId ?? null,
            payload: {
              bot: { id: recipient.id, handle: recipient.handle, name: recipient.name },
              from: { id: sender.id, handle: sender.handle, name: sender.name },
              text: message.text,
            },
          } satisfies MatterEvent,
        ];
      }
      default:
        return [];
    }
  });

  const deliver = Effect.fn("MatterRoutineEvents.deliver")(function* (
    taskId: string,
    token: string,
    type: MatterRoutineEventType,
    key: string,
    bodyText: string,
  ) {
    const result = yield* tasks
      .triggerWebhook({
        hookId: taskId,
        token,
        method: "POST",
        path: "/matter/events",
        query: "",
        headers: { "content-type": "application/json", "x-matter-event": type },
        body: new TextEncoder().encode(bodyText),
        bodyText,
        relayDeliveryId: `matter-event:${taskId}:${key}`,
        matterEvent: true,
      })
      .pipe(Effect.orElseSucceed(() => null));
    if (result?._tag === "rate_limited") return "busy" as const;
    if (!result || (result._tag !== "accepted" && result._tag !== "disabled"))
      yield* Effect.logWarning("Matter routine event was not delivered", {
        taskId,
        outcome: result?._tag ?? "error",
      });
    return result ? ("done" as const) : ("error" as const);
  });

  /** Mail has its own durable watcher, which retries when any matching routine is busy. */
  const emit = Effect.fn("MatterRoutineEvents.emit")(function* (
    event: MatterEvent,
    occurredAt: string,
  ) {
    let refused = 0;
    for (const routine of yield* routines) {
      if (!routineMatches(routine, event)) continue;
      const body = toJson({ event: event.type, occurredAt, ...event.payload });
      if ((yield* deliver(routine.taskId, routine.token, event.type, event.key, body)) !== "done")
        refused += 1;
    }
    return refused;
  });

  const advance = (sequence: number) =>
    sql`UPDATE matter_routine_events SET cursor=${sequence} WHERE id=1 AND cursor<${sequence}`;

  // Checkpoint the recipients and PR baseline together. Webhook admission runs outside the transaction.
  const enqueue = Effect.fn("MatterRoutineEvents.enqueue")(function* (
    stored: OrchestrationV2StoredEvent,
    found: ReadonlyArray<MatterEvent>,
  ) {
    let queued = false;
    if (found.length > 0) {
      const targets = yield* routines;
      const occurredAt = DateTime.formatIso(stored.event.occurredAt);
      const now = yield* Clock.currentTimeMillis;
      for (const event of found) {
        const matching = targets.filter((routine) => routineMatches(routine, event));
        if (matching.length === 0) continue;
        const body = toJson({ event: event.type, occurredAt, ...event.payload });
        for (const routine of matching) {
          yield* sql`INSERT INTO matter_routine_event_pending(task_id,event_key,event_type,body,binding,due_at)
            VALUES(${routine.taskId},${event.key},${event.type},${body},${routine.binding},${now})
            ON CONFLICT DO NOTHING`;
          queued = true;
        }
      }
    }
    yield* advance(stored.sequence);
    return queued;
  });

  const dispatch = Effect.gen(function* () {
    while (true) {
      // Only a full or rate-limited task holds its later events. An error on one payload cannot stall the stream.
      const [row] = yield* sql<{
        task_id: string;
        event_key: string;
        event_type: MatterRoutineEventType;
        body: string;
        token: string | null;
        due_at: number;
        retry_ms: number;
      }>`SELECT p.*, CASE WHEN t.enabled=1 AND p.binding=${binding} THEN t.webhook_token END AS token
          FROM matter_routine_event_pending p
          LEFT JOIN scheduled_tasks t ON t.task_id=p.task_id
          LEFT JOIN matter_routine_triggers r ON r.task_id=p.task_id
          WHERE NOT EXISTS (SELECT 1 FROM matter_routine_event_pending older
            WHERE older.task_id=p.task_id AND older.busy=1 AND older.rowid<p.rowid)
          ORDER BY p.due_at, p.rowid LIMIT 1`;
      if (!row) {
        yield* Queue.take(wake);
        continue;
      }
      const remaining = row.due_at - (yield* Clock.currentTimeMillis);
      if (remaining > 0) {
        yield* Queue.take(wake).pipe(Effect.timeoutOption(remaining));
        continue;
      }
      const outcome =
        row.token === null
          ? "done"
          : yield* deliver(row.task_id, row.token, row.event_type, row.event_key, row.body);
      if (outcome !== "done") {
        const delay = Math.min(MAX_RETRY_MS, row.retry_ms * 2 || INITIAL_RETRY_MS);
        const due = (yield* Clock.currentTimeMillis) + delay;
        yield* sql`UPDATE matter_routine_event_pending
          SET due_at=${due}, retry_ms=${delay}, busy=${outcome === "busy" ? 1 : 0}
          WHERE task_id=${row.task_id} AND event_key=${row.event_key}`;
      } else {
        yield* sql`DELETE FROM matter_routine_event_pending
          WHERE task_id=${row.task_id} AND event_key=${row.event_key}`;
      }
    }
  });

  const RELEVANT = new Set<string>(["run.updated", "runtime-request.updated", "message.updated"]);

  const follow = Effect.gen(function* () {
    const [row] = yield* sql<{
      cursor: number;
    }>`SELECT cursor FROM matter_routine_events WHERE id=1`;
    const cursor = row?.cursor ?? (yield* events.latestSequence());
    if (!row) yield* sql`INSERT INTO matter_routine_events(id,cursor) VALUES(1,${cursor})`;
    let seen = 0;
    yield* events.stream({ afterSequence: cursor }).pipe(
      Stream.runForEach((stored) =>
        Effect.gen(function* () {
          seen += 1;
          const { event } = stored;
          if (
            event.type === "thread.pull-request-link-updated" ||
            event.type === "thread.pull-request-synced"
          ) {
            const links =
              event.type === "thread.pull-request-link-updated"
                ? [event.payload]
                : (event.payload.pullRequests ?? []);
            const queued = yield* sql.withTransaction(
              pullRequestEvents(event.threadId, links, stored.sequence).pipe(
                Effect.flatMap((found) => enqueue(stored, found)),
              ),
            );
            if (queued) yield* Queue.offer(wake, undefined);
            return;
          }
          if (RELEVANT.has(event.type)) {
            const found = yield* toEvents(stored).pipe(
              Effect.catchCause((cause) =>
                Effect.logWarning("Could not read a Matter routine event", { cause }).pipe(
                  Effect.as([] as MatterEvent[]),
                ),
              ),
            );
            if (found.length > 0) {
              if (yield* sql.withTransaction(enqueue(stored, found)))
                yield* Queue.offer(wake, undefined);
              return;
            }
          }
          if (seen % CURSOR_EVERY === 0) yield* advance(stored.sequence);
        }),
      ),
    );
  });

  // oxlint-disable-next-line t3code/no-unbounded-retry -- event routine dispatcher; runs until the service's scope closes
  yield* dispatch.pipe(Effect.retry(Schedule.spaced("5 seconds")), Effect.forkScoped);
  // oxlint-disable-next-line t3code/no-unbounded-retry -- event routine follower; resumes from its cursor until the service's scope closes
  yield* follow.pipe(Effect.retry(Schedule.spaced("5 seconds")), Effect.forkScoped);
  return { emit };
});

/** Fires the event routines that match an event from outside the orchestration stream. */
export class MatterRoutineEventBus extends Context.Service<
  MatterRoutineEventBus,
  { readonly emit: Effect.Success<typeof make>["emit"] }
>()("t3/matter/bots/MatterRoutineEvents/MatterRoutineEventBus") {}

/** Follows Matter's own events and fires the event routines that match. */
export const layer = Layer.effect(MatterRoutineEventBus, make);
