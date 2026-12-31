import { CommandId, MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  MATTER_ORCHESTRATOR_ASK_TEXT_MAX_LENGTH,
  MATTER_ORCHESTRATOR_NOTE_MAX_LENGTH,
  type MatterOrchestratorAsk,
  type MatterOrchestratorAskState,
  type MatterOrchestratorAskUpdateState,
  type MatterOrchestratorThreadState,
  type MatterOrchestratorThreadSummary,
} from "@t3tools/contracts/matterOrchestrator";
import type {
  OrchestrationV2ConversationMessage,
  OrchestrationV2Run,
} from "@t3tools/contracts/orchestrationV2";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as EventSink from "../../orchestration-v2/EventSink.ts";
import * as Threads from "../../orchestration-v2/ThreadManagementService.ts";
import * as ServerSettings from "../../serverSettings.ts";
import {
  matterOrchestratorReminderText,
  matterOrchestratorTurnBlock,
} from "./matterOrchestratorInstructions.ts";
import {
  registerMatterOrchestrator,
  setMatterOrchestratorThread,
} from "./matterOrchestratorRegistry.ts";

const CURSOR_EVERY = 500;
/** A finished turn is judged a moment later, so a queued message that starts next counts. */
const REMIND_AFTER_MS = 3_000;
export const MATTER_ORCHESTRATOR_REMINDER_PREFIX = "matter-orchestrator:remind:";
const TERMINAL_RUN = new Set<OrchestrationV2Run["status"]>([
  "completed",
  "interrupted",
  "failed",
  "cancelled",
  "rolled_back",
]);

export class MatterOrchestratorError extends Schema.TaggedError<MatterOrchestratorError>()(
  "MatterOrchestratorError",
  {
    reason: Schema.Literals(["not_found", "store_failed"]),
    detail: Schema.optional(Schema.String),
  },
) {}

export interface MatterOrchestratorAskUpdate {
  readonly state: MatterOrchestratorAskUpdateState;
  readonly taskId?: string | null | undefined;
  readonly childThreadId?: string | null | undefined;
  readonly note?: string | null | undefined;
}

export class MatterOrchestratorService extends Context.Service<
  MatterOrchestratorService,
  {
    readonly get: (
      threadId: string,
    ) => Effect.Effect<MatterOrchestratorThreadState, MatterOrchestratorError>;
    readonly changes?: Stream.Stream<void>;
    readonly setEnabled: (
      threadId: string,
      enabled: boolean,
    ) => Effect.Effect<MatterOrchestratorThreadState, MatterOrchestratorError>;
    readonly enabledThreadIds: Effect.Effect<ReadonlyArray<ThreadId>, MatterOrchestratorError>;
    readonly threadSummaries: Effect.Effect<
      ReadonlyArray<MatterOrchestratorThreadSummary>,
      MatterOrchestratorError
    >;
    readonly updateAsk: (
      threadId: string,
      messageId: string,
      update: MatterOrchestratorAskUpdate,
    ) => Effect.Effect<MatterOrchestratorAsk, MatterOrchestratorError>;
  }
>()("t3/matter/orchestrator/MatterOrchestratorService") {}

/** Bare commands carry no ask: `/default`, `/goal clear`, `/orchestrate off`. */
const BARE_COMMAND = /^\/[\w:-]+(?:\s+(?:clear|off|on))?$/i;

/** Whether a message in an orchestrator thread is something the user asked for. */
function isMatterOrchestratorAskMessage(message: OrchestrationV2ConversationMessage): boolean {
  if (message.role !== "user" || message.createdBy === "system") return false;
  if (message.delegatedCompletion || message.idleCompaction || message.workflowScript) return false;
  if (message.scheduledTaskId !== undefined) return false;
  const text = message.text.trim();
  return text !== "" && !BARE_COMMAND.test(text);
}

interface AskRow {
  message_id: string;
  thread_id: string;
  text: string;
  state: string;
  task_id: string | null;
  child_thread_id: string | null;
  note: string | null;
  reminded_at: string | null;
  created_at: string;
  updated_at: string;
}

const toAsk = (row: AskRow): MatterOrchestratorAsk => ({
  messageId: MessageId.make(row.message_id),
  threadId: ThreadId.make(row.thread_id),
  text: row.text,
  state: row.state as MatterOrchestratorAskState,
  taskId: row.task_id,
  childThreadId: row.child_thread_id === null ? null : ThreadId.make(row.child_thread_id),
  note: row.note,
  remindedAt: row.reminded_at,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;
const nowIso = DateTime.now.pipe(Effect.map(DateTime.formatIso));

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const changes = yield* PubSub.sliding<void>(1);
  const events = yield* EventSink.EventSinkV2;
  const threads = yield* Threads.ThreadManagementService;

  yield* sql`CREATE TABLE IF NOT EXISTS matter_orchestrator_threads (
    thread_id TEXT PRIMARY KEY, enabled INTEGER NOT NULL, since TEXT, updated_at TEXT NOT NULL)`;
  // run_id: the run that carried the message; seen: a turn that carried it has ended.
  yield* sql`CREATE TABLE IF NOT EXISTS matter_orchestrator_asks (
    message_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, text TEXT NOT NULL,
    state TEXT NOT NULL, task_id TEXT, child_thread_id TEXT, note TEXT, run_id TEXT,
    seen INTEGER NOT NULL DEFAULT 0, reminded_at TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`;
  yield* sql`CREATE INDEX IF NOT EXISTS matter_orchestrator_asks_thread
    ON matter_orchestrator_asks(thread_id, created_at)`;
  yield* sql`CREATE TABLE IF NOT EXISTS matter_orchestrator_cursor (
    id INTEGER PRIMARY KEY CHECK (id = 1), cursor INTEGER NOT NULL)`;

  const storeFailed = (error: unknown) =>
    new MatterOrchestratorError({ reason: "store_failed", detail: String(error) });

  const readAsks = (threadId: string) =>
    sql<AskRow>`SELECT * FROM matter_orchestrator_asks WHERE thread_id=${threadId}
      ORDER BY created_at, message_id`.pipe(Effect.map((rows) => rows.map(toAsk)));

  const get = Effect.fn("MatterOrchestratorService.get")(function* (threadId: string) {
    const [row] = yield* sql<{
      enabled: number;
      since: string | null;
    }>`SELECT enabled, since FROM matter_orchestrator_threads WHERE thread_id=${threadId}`;
    return {
      threadId: ThreadId.make(threadId),
      enabled: row?.enabled === 1,
      since: row?.since ?? null,
      asks: yield* readAsks(threadId),
    } satisfies MatterOrchestratorThreadState;
  }, Effect.mapError(storeFailed));

  const setEnabled = Effect.fn("MatterOrchestratorService.setEnabled")(
    function* (threadId: string, enabled: boolean) {
      const now = yield* nowIso;
      yield* sql`INSERT INTO matter_orchestrator_threads(thread_id, enabled, since, updated_at)
        VALUES(${threadId}, ${enabled ? 1 : 0}, ${enabled ? now : null}, ${now})
        ON CONFLICT(thread_id) DO UPDATE SET
          since = CASE WHEN excluded.enabled = 1 AND matter_orchestrator_threads.enabled = 0
            THEN excluded.since ELSE matter_orchestrator_threads.since END,
          enabled = excluded.enabled, updated_at = excluded.updated_at`;
      setMatterOrchestratorThread(threadId, enabled);
      yield* PubSub.publish(changes, undefined);
    },
    (effect, threadId) => effect.pipe(Effect.mapError(storeFailed), Effect.andThen(get(threadId))),
  );

  const enabledThreadIds = sql<{
    thread_id: string;
  }>`SELECT thread_id FROM matter_orchestrator_threads WHERE enabled=1`.pipe(
    Effect.map((rows) => rows.map((row) => ThreadId.make(row.thread_id))),
    Effect.mapError(storeFailed),
  );

  const threadSummaries = sql<{
    thread_id: string;
    open_asks: number | null;
    waiting_on_user: number | null;
  }>`SELECT t.thread_id,
      SUM(CASE WHEN a.state NOT IN ('done', 'dropped') THEN 1 ELSE 0 END) AS open_asks,
      SUM(CASE WHEN a.state = 'waiting_on_user' THEN 1 ELSE 0 END) AS waiting_on_user
    FROM matter_orchestrator_threads t
    LEFT JOIN matter_orchestrator_asks a ON a.thread_id = t.thread_id
    WHERE t.enabled=1 GROUP BY t.thread_id`.pipe(
    Effect.map((rows) =>
      rows.map((row): MatterOrchestratorThreadSummary => ({
        threadId: ThreadId.make(row.thread_id),
        openAsks: Number(row.open_asks ?? 0),
        waitingOnUser: Number(row.waiting_on_user ?? 0),
      })),
    ),
    Effect.mapError(storeFailed),
  );

  const updateAsk = Effect.fn("MatterOrchestratorService.updateAsk")(function* (
    threadId: string,
    messageId: string,
    update: MatterOrchestratorAskUpdate,
  ) {
    const [row] = yield* sql<AskRow>`SELECT * FROM matter_orchestrator_asks
      WHERE thread_id=${threadId} AND message_id=${messageId}`.pipe(Effect.mapError(storeFailed));
    if (!row) return yield* new MatterOrchestratorError({ reason: "not_found", detail: messageId });
    const next: AskRow = {
      ...row,
      state: update.state,
      task_id: update.taskId === undefined ? row.task_id : update.taskId,
      child_thread_id:
        update.childThreadId === undefined ? row.child_thread_id : update.childThreadId,
      note:
        update.note === undefined
          ? row.note
          : update.note === null || update.note.trim() === ""
            ? null
            : clip(update.note.trim(), MATTER_ORCHESTRATOR_NOTE_MAX_LENGTH),
      updated_at: yield* nowIso,
    };
    yield* sql`UPDATE matter_orchestrator_asks SET state=${next.state}, task_id=${next.task_id},
        child_thread_id=${next.child_thread_id}, note=${next.note}, updated_at=${next.updated_at}
      WHERE message_id=${messageId}`.pipe(Effect.mapError(storeFailed));
    yield* PubSub.publish(changes, undefined);
    return toAsk(next);
  });

  // Orchestrate moved behind a Labs switch that starts off. A server where someone already used it
  // answers the switch for them, once, so nothing they rely on goes away.
  const settings = yield* ServerSettings.ServerSettingsService;
  yield* Effect.gen(function* () {
    if ((yield* settings.getSettings).matterOrchestrateEnabled !== undefined) return;
    const used = yield* sql`SELECT 1 FROM matter_orchestrator_threads
      WHERE since IS NOT NULL LIMIT 1`;
    if (used.length > 0) yield* settings.updateSettings({ matterOrchestrateEnabled: true });
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("Could not carry Orchestrate over to its Labs switch", { cause }),
    ),
  );

  const enabledNow = yield* enabledThreadIds;
  registerMatterOrchestrator(
    (threadId, messageId) =>
      readAsks(threadId).pipe(
        Effect.orElseSucceed((): ReadonlyArray<MatterOrchestratorAsk> => []),
        Effect.map((asks) => matterOrchestratorTurnBlock(asks, messageId)),
      ),
    enabledNow,
  );
  yield* Effect.addFinalizer(() => Effect.sync(() => registerMatterOrchestrator(null)));

  const isEnabled = (threadId: string) =>
    sql<{ enabled: number }>`SELECT enabled FROM matter_orchestrator_threads
      WHERE thread_id=${threadId}`.pipe(Effect.map(([row]) => row?.enabled === 1));

  const recordAsk = Effect.fnUntraced(function* (message: OrchestrationV2ConversationMessage) {
    if (!isMatterOrchestratorAskMessage(message) || !(yield* isEnabled(message.threadId))) return;
    const at = DateTime.formatIso(message.createdAt);
    const text = clip(message.text.trim(), MATTER_ORCHESTRATOR_ASK_TEXT_MAX_LENGTH);
    // A message edited while still queued keeps its ask; only its words and run follow.
    yield* sql`INSERT INTO matter_orchestrator_asks
        (message_id, thread_id, text, state, run_id, created_at, updated_at)
      VALUES(${message.id}, ${message.threadId}, ${text}, 'open', ${message.runId}, ${at}, ${at})
      ON CONFLICT(message_id) DO UPDATE SET
        text = CASE WHEN matter_orchestrator_asks.state='open' THEN excluded.text
          ELSE matter_orchestrator_asks.text END,
        run_id = COALESCE(excluded.run_id, matter_orchestrator_asks.run_id)`;
  });

  const finishedTurns = yield* Queue.unbounded<{ threadId: string; runId: string }>();

  const recordRun = Effect.fnUntraced(function* (run: OrchestrationV2Run) {
    if (!TERMINAL_RUN.has(run.status) || !(yield* isEnabled(run.threadId))) return;
    yield* sql`UPDATE matter_orchestrator_asks SET seen=1
      WHERE thread_id=${run.threadId} AND (run_id=${run.id} OR run_id IS NULL)`;
    // Only a turn that ended on its own leaves asks behind; a stopped or failed one is the user's.
    if (
      run.status === "completed" &&
      !run.userMessageId.startsWith(MATTER_ORCHESTRATOR_REMINDER_PREFIX)
    )
      yield* Queue.offer(finishedTurns, { threadId: run.threadId, runId: run.id });
  });

  /** Wakes the lead once about asks a finished turn left open, unless work is still going. */
  const remind = Effect.fn("MatterOrchestratorService.remind")(function* (
    threadId: string,
    runId: string,
  ) {
    if (!(yield* isEnabled(threadId))) return;
    const shell = yield* threads
      .getThreadShell(ThreadId.make(threadId))
      .pipe(Effect.orElseSucceed(() => null));
    if (
      shell === null ||
      shell.archivedAt !== null ||
      shell.settledAt !== null ||
      shell.activeRunId !== null ||
      shell.pendingRuntimeRequest !== null ||
      (shell.runningSubagentCount ?? 0) > 0 ||
      (shell.pendingBackgroundTasks ?? []).some((task) => task.kind === "subagent")
    )
      return;
    const untouched = (yield* sql<AskRow>`SELECT * FROM matter_orchestrator_asks
      WHERE thread_id=${threadId} AND state='open' AND seen=1 AND reminded_at IS NULL
      ORDER BY created_at`).map(toAsk);
    if (untouched.length === 0) return;
    const id = `${MATTER_ORCHESTRATOR_REMINDER_PREFIX}${runId}`;
    yield* threads.sendToThread({
      projectId: shell.projectId,
      commandId: CommandId.make(id),
      threadId: shell.id,
      messageId: MessageId.make(id),
      text: matterOrchestratorReminderText(untouched),
      attachments: [],
      mode: "queue",
      createdBy: "system",
      creationSource: "server",
    });
    const now = yield* nowIso;
    yield* sql`UPDATE matter_orchestrator_asks SET reminded_at=${now}
      WHERE message_id IN ${sql.in(untouched.map((ask) => ask.messageId))}`;
  });

  const reminders = Effect.gen(function* () {
    const turn = yield* Queue.take(finishedTurns);
    yield* Effect.sleep(REMIND_AFTER_MS);
    yield* remind(turn.threadId, turn.runId).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Could not remind an orchestrator thread of its asks", { cause }),
      ),
    );
  }).pipe(Effect.forever);

  const forget = (threadId: string) =>
    sql`DELETE FROM matter_orchestrator_asks WHERE thread_id=${threadId}`.pipe(
      Effect.andThen(sql`DELETE FROM matter_orchestrator_threads WHERE thread_id=${threadId}`),
    );

  const advance = (sequence: number) =>
    sql`UPDATE matter_orchestrator_cursor SET cursor=${sequence} WHERE id=1 AND cursor<${sequence}`;

  const follow = Effect.gen(function* () {
    const [row] = yield* sql<{
      cursor: number;
    }>`SELECT cursor FROM matter_orchestrator_cursor WHERE id=1`;
    const cursor = row?.cursor ?? (yield* events.latestSequence());
    if (!row) yield* sql`INSERT INTO matter_orchestrator_cursor(id, cursor) VALUES(1, ${cursor})`;
    let seen = 0;
    yield* events.stream({ afterSequence: cursor }).pipe(
      Stream.runForEach((stored) =>
        Effect.gen(function* () {
          seen += 1;
          const { event } = stored;
          if (event.type === "message.updated" || event.type === "run.updated") {
            yield* (
              event.type === "message.updated" ? recordAsk(event.payload) : recordRun(event.payload)
            ).pipe(
              // A failed write ends the follower before the cursor moves, so the retry records it.
              Effect.catchDefect((cause) =>
                Effect.logWarning("Could not record an orchestrator ask", { cause }),
              ),
            );
            if (event.type === "message.updated") yield* advance(stored.sequence);
            return;
          }
          if (event.type === "thread.deleted") yield* forget(event.threadId);
          if (seen % CURSOR_EVERY === 0) yield* advance(stored.sequence);
        }),
      ),
    );
  }).pipe(
    Effect.tapError((cause) =>
      Effect.logWarning("The orchestrator ask ledger stopped; resuming shortly", { cause }),
    ),
  );

  // oxlint-disable-next-line t3code/no-unbounded-retry -- ask ledger follower; resumes from its cursor until the service's scope closes
  yield* follow.pipe(Effect.retry(Schedule.spaced("5 seconds")), Effect.forkScoped);
  yield* reminders.pipe(Effect.forkScoped);

  return {
    changes: Stream.fromPubSub(changes),
    get,
    setEnabled,
    enabledThreadIds,
    threadSummaries,
    updateAsk,
  };
});

export const layer = Layer.effect(MatterOrchestratorService, make);
