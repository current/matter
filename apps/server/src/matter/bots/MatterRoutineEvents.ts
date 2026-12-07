import {
  MatterRoutineEventTrigger,
  type MatterRoutineEventType,
  type OrchestrationV2StoredEvent,
  type ThreadId,
  type ThreadPullRequestLink,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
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
const fromJson = Schema.decodeUnknownSync(Json);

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

  const routines = Effect.gen(function* () {
    const rows = yield* sql<{
      task_id: string;
      webhook_token: string | null;
      thread_id: string | null;
      trigger_json: string;
    }>`SELECT t.task_id, t.webhook_token, t.thread_id, r.trigger_json
       FROM scheduled_tasks t JOIN matter_routine_triggers r ON r.task_id = t.task_id
       WHERE t.enabled = 1 AND json_extract(r.trigger_json, '$.type') = 'event'`;
    return rows.flatMap((row): EventRoutine[] => {
      const trigger = decodeTrigger(row.trigger_json);
      return row.webhook_token !== null && Option.isSome(trigger)
        ? [
            {
              taskId: row.task_id,
              token: row.webhook_token,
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
      // The first state seen is the baseline.
      if (!row) continue;
      const thread = yield* threadInfo(threadId);
      found.push({
        type: "pull_request.changed",
        key: `pr:${key}:${text}`,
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
            previous: fromJson(row.state),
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
        return [
          {
            type: "bot.message",
            key: `message:${message.id}`,
            threadId: event.threadId,
            sourceThreadId: message.senderThreadId,
            projectId: null,
            payload: {
              bot: { id: recipient.id, handle: recipient.handle, name: recipient.name },
              from: { id: sender.id, handle: sender.handle, name: sender.name },
              text: message.text,
            },
          } satisfies MatterEvent,
        ];
      }
      case "thread.pull-request-link-updated":
        return yield* pullRequestEvents(event.threadId, [event.payload]);
      case "thread.pull-request-synced":
        return yield* pullRequestEvents(event.threadId, event.payload.pullRequests ?? []);
      default:
        return [];
    }
  });

  /** Fires every matching routine; returns how many were busy or failed and can take it later. */
  const deliver = Effect.fn("MatterRoutineEvents.deliver")(function* (
    event: MatterEvent,
    occurredAt: string,
  ) {
    const matching = (yield* routines).filter((routine) => routineMatches(routine, event));
    let refused = 0;
    for (const routine of matching) {
      const bodyText = toJson({ event: event.type, occurredAt, ...event.payload });
      const result = yield* tasks
        .triggerWebhook({
          hookId: routine.taskId,
          token: routine.token,
          method: "POST",
          path: "/matter/events",
          query: "",
          headers: { "content-type": "application/json", "x-matter-event": event.type },
          body: new TextEncoder().encode(bodyText),
          bodyText,
          relayDeliveryId: `matter-event:${routine.taskId}:${event.key}`,
          matterEvent: true,
        })
        .pipe(Effect.orElseSucceed(() => null));
      if (!result || result._tag === "rate_limited") refused += 1;
      if (!result || (result._tag !== "accepted" && result._tag !== "disabled"))
        yield* Effect.logWarning("Matter routine event was not delivered", {
          taskId: routine.taskId,
          outcome: result?._tag ?? "error",
        });
    }
    return refused;
  });

  const RELEVANT = new Set<string>([
    "run.updated",
    "runtime-request.updated",
    "message.updated",
    "thread.pull-request-link-updated",
    "thread.pull-request-synced",
  ]);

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
          if (RELEVANT.has(stored.event.type)) {
            const found = yield* toEvents(stored).pipe(
              Effect.catchCause((cause) =>
                Effect.logWarning("Could not read a Matter routine event", { cause }).pipe(
                  Effect.as([] as MatterEvent[]),
                ),
              ),
            );
            const occurredAt = DateTime.formatIso(stored.event.occurredAt);
            for (const event of found) yield* deliver(event, occurredAt);
            if (found.length === 0 && seen % CURSOR_EVERY !== 0) return;
          } else if (seen % CURSOR_EVERY !== 0) return;
          yield* sql`UPDATE matter_routine_events SET cursor=${stored.sequence} WHERE id=1 AND cursor<${stored.sequence}`;
        }),
      ),
    );
  });

  return { emit: deliver, follow: follow.pipe(Effect.retry(Schedule.spaced("5 seconds"))) };
});

/** Fires the event routines that match an event from outside the orchestration stream. */
export class MatterRoutineEventBus extends Context.Service<
  MatterRoutineEventBus,
  { readonly emit: Effect.Success<typeof make>["emit"] }
>()("t3/matter/bots/MatterRoutineEvents/MatterRoutineEventBus") {}

/** Follows Matter's own events and fires the event routines that match. */
export const layer = Layer.effect(
  MatterRoutineEventBus,
  make.pipe(
    Effect.tap(({ follow }) => Effect.forkScoped(follow)),
    Effect.map(({ emit }) => ({ emit })),
  ),
);
