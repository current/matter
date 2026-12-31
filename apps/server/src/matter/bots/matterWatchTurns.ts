import type {
  MessageId,
  ProjectId,
  RunId,
  ScheduledTaskId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as Threads from "../../orchestration-v2/ThreadManagementService.ts";
import { runHistoryReach } from "./matterBotRoutines.ts";
import { routineTarget } from "./MatterBotDatabase.ts";

export const routineTurnFields = (
  task: Pick<ScheduledTask, "inChat" | "title" | "matterTrigger"> & {
    schedule: Pick<ScheduledTask["schedule"], "type">;
  },
) => ({
  hiddenPrompt: true,
  ...(task.matterTrigger || task.schedule.type === "webhook" ? { outsideInput: true } : {}),
  trigger: task.schedule.type === "webhook" ? ("webhook" as const) : ("routine" as const),
  routineLabel: task.title,
  freshContext:
    task.matterTrigger?.type === "watch" ||
    task.matterTrigger?.type === "gmail" ||
    runHistoryReach({ trigger: "routine", routine: task }) === "recent",
});

type Pending = {
  task_id: ScheduledTaskId;
  bot_id: string;
  task_updated_at: string;
  project_id: ProjectId;
  thread_id: ThreadId;
  message_id: MessageId;
  started_at: string;
  command_id: string;
  run_id: RunId | null;
  status: string;
};

const problems = {
  dispatch_failed: "The automation could not start a turn.",
  failed: "The automation run failed.",
  interrupted: "The automation run was interrupted.",
  cancelled: "The automation run was cancelled.",
  rolled_back: "The automation run was rolled back.",
  stale: "The automation run has no confirmed outcome.",
};

// The scheduler's stored 'running' reserves a dispatch slot. Waiting on a bot must not
// reserve that slot or prevent later checks from observing new changes.
export function withWatchOutcome(task: ScheduledTask, held: boolean): ScheduledTask {
  const watch = task.matterWatch;
  const turn = watch?.lastTurn;
  if (!watch || !turn || turn.startedAt !== task.lastRunAt) return task;
  switch (turn.status) {
    case "dispatching":
      return task;
    case "accepted":
      return held ? task : { ...task, lastRunStatus: "running", lastRunError: null };
    case "completed":
      return { ...task, lastRunStatus: "succeeded", lastRunError: null };
    default: {
      const error = `${problems[turn.status]} Check the bot chat for partial work before retrying.`;
      return {
        ...task,
        lastRunStatus: "failed",
        lastRunError: error,
        matterWatch: { ...watch, error: watch.error ?? error },
      };
    }
  }
}

export const retryFireKey = (taskId: ScheduledTaskId, started: number, source: MessageId) =>
  `${taskId}:${started}:retry:${source.slice(`scheduled-task-message:${taskId}:`.length)}`;

export const make = Effect.fn("MatterWatchTurns.make")(function* (
  notify: Effect.Effect<void>,
  waitMs: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const threads = yield* Threads.ThreadManagementService;
  const scope = yield* Effect.scope;

  // Reserve ordinary bot turns in the same transaction that marks the task running.
  // Page and Gmail watches reserve theirs with the observation instead.
  const reserve = Effect.fn("MatterWatchTurns.reserve")(function* (
    task: ScheduledTask,
    startedAt: string,
    commandId: string,
    messageId: string,
  ) {
    const target = routineTarget(task);
    // Moving a thread can change the project without going through saveRoutineBinding.
    yield* sql`INSERT OR REPLACE INTO matter_routine_watch(task_id,target)
      SELECT ${task.id},${target} WHERE NOT EXISTS (
        SELECT 1 FROM matter_routine_watch WHERE task_id=${task.id} AND target=${target}
      )`;
    const rows = yield* sql`INSERT INTO matter_routine_watch_turns
      (task_id,bot_id,project_id,thread_id,task_updated_at,started_at,command_id,message_id,status)
      SELECT task_id,bot_id,project_id,thread_id,updated_at,${startedAt},${commandId},${messageId},'dispatching'
      FROM scheduled_tasks JOIN matter_bot_routines USING(task_id) JOIN matter_routine_watch USING(task_id)
      WHERE task_id=${task.id} AND bot_id=${task.botId ?? null} AND project_id=${task.projectId}
        AND thread_id=${task.threadId} AND target=${target}
        AND created_at=${task.createdAt} AND updated_at=${task.updatedAt}
        AND COALESCE((SELECT revision FROM matter_routine_inputs i WHERE i.task_id=${task.id}),0)=${task.matterInputs?.revision ?? 0}
      ON CONFLICT(message_id) DO UPDATE SET status='dispatching',settled_at=NULL,
        started_at=excluded.started_at,task_updated_at=excluded.task_updated_at
        WHERE status='dispatch_failed'
      RETURNING task_id`;
    return rows.length > 0;
  });

  const webhookDelivery = (turn: Pending) => {
    const prefix = `scheduled-task:${turn.task_id}:webhook:`;
    if (!turn.command_id.startsWith(`${prefix}delivery:`)) return null;
    const id = turn.command_id.slice(prefix.length);
    return turn.message_id === `scheduled-task-message:${turn.task_id}:webhook:${id}` ? id : null;
  };

  const pendingTurn = (turn: Pending) =>
    sql`message_id=${turn.message_id} AND task_id=${turn.task_id} AND bot_id=${turn.bot_id}
      AND thread_id=${turn.thread_id} AND project_id=${turn.project_id}
      AND started_at=${turn.started_at} AND task_updated_at=${turn.task_updated_at}
      AND settled_at IS NULL AND status IN ('accepted','stale')`;

  const settle = Effect.fn("MatterWatchTurns.settle")(function* (
    turn: Pending,
    status: Threads.ThreadManagementTerminalRunStatus | "stale",
    runId: RunId | null,
    waiting = false,
  ) {
    const now = DateTime.formatIso(yield* DateTime.now);
    const update = sql`UPDATE matter_routine_watch_turns
      SET status=${status},run_id=COALESCE(run_id,${runId}),settled_at=${waiting ? null : now}
      WHERE ${pendingTurn(turn)} RETURNING task_id`;
    // Only the current binding's own completed turn can spend a one-time task.
    const spend = sql`DELETE FROM scheduled_tasks
      WHERE task_id=${turn.task_id} AND last_run_at=${turn.started_at} AND next_run_at IS NULL
        AND json_extract(schedule_json,'$.type')='once'
        AND julianday(last_run_at)>=julianday(json_extract(schedule_json,'$.runAt'))
        AND thread_id=${turn.thread_id} AND project_id=${turn.project_id}`;
    const changed =
      status === "completed" && webhookDelivery(turn) === null
        ? yield* sql.withTransaction(
            update.pipe(Effect.tap((rows) => (rows.length ? Effect.asVoid(spend) : Effect.void))),
          )
        : yield* update;
    if (changed.length) yield* notify;
    return changed.length > 0;
  });

  const follow = Effect.fn("MatterWatchTurns.follow")(function* (turn: Pending) {
    const started = Date.parse(turn.started_at);
    const key = `${turn.task_id}:${started}`;
    const [retry] = turn.command_id.startsWith(`scheduled-task:${key}:retry:`)
      ? yield* sql<{ source_id: MessageId }>`SELECT q.source_id FROM matter_routine_reply_retries q
        JOIN matter_routine_watch_turns t ON t.message_id=q.source_id
        WHERE q.retry_id=${turn.message_id} AND t.task_id=${turn.task_id} AND t.bot_id=${turn.bot_id}
          AND t.project_id=${turn.project_id} AND t.thread_id=${turn.thread_id}`
      : [];
    const replacement = retry && retryFireKey(turn.task_id, started, retry.source_id);
    if (
      !Number.isFinite(started) ||
      (webhookDelivery(turn) === null &&
        !(
          replacement &&
          turn.message_id === `scheduled-task-message:${replacement}` &&
          turn.command_id === `scheduled-task:${replacement}`
        ) &&
        !["manual", "scheduled"].some(
          (trigger) =>
            turn.message_id === `scheduled-task-message:${key}:${trigger}` &&
            turn.command_id === `scheduled-task:${key}:${trigger}`,
        ))
    )
      return yield* settle(turn, "stale", turn.run_id);
    const thread = { threadId: turn.thread_id, projectId: turn.project_id };
    const {
      runs: [sent],
    } = yield* threads.getProjectThreadRecords(thread, ["runs"], {
      scheduledRunMessageId: turn.message_id,
    });
    if (
      !sent?.id ||
      sent.userMessageId !== turn.message_id ||
      sent.threadId !== turn.thread_id ||
      (turn.run_id !== null && sent.id !== turn.run_id)
    )
      return yield* settle(turn, "stale", turn.run_id);
    if (Threads.isTerminalRunStatus(sent.status)) return yield* settle(turn, sent.status, sent.id);
    if (!turn.run_id)
      yield* sql`UPDATE matter_routine_watch_turns SET run_id=${sent.id} WHERE ${pendingTurn(turn)} AND run_id IS NULL`;
    // waitForThread can follow a steer or continuation. Only this routine's own run is evidence.
    const age = DateTime.toEpochMillis(yield* DateTime.now) - started;
    let stale = turn.status === "stale";
    while (true) {
      const { run, timedOut } = yield* threads.waitForThread({
        ...thread,
        runId: sent.id,
        timeoutMs: stale ? waitMs : Math.max(1, waitMs - Math.max(0, age)),
      });
      if (
        !run ||
        run.id !== sent.id ||
        run.userMessageId !== turn.message_id ||
        run.threadId !== turn.thread_id
      )
        return yield* settle(turn, "stale", sent.id);
      if (Threads.isTerminalRunStatus(run.status)) return yield* settle(turn, run.status, sent.id);
      if (!timedOut) return yield* settle(turn, "stale", sent.id);
      if (!stale && !(yield* settle(turn, "stale", sent.id, true))) return;
      stale = true;
    }
  });

  const observe = (turn: Pending) =>
    follow(turn).pipe(
      Effect.catch(() => settle(turn, "stale", turn.run_id)),
      Effect.catch(() =>
        Effect.logWarning("Could not record routine outcome", { taskId: turn.task_id }),
      ),
      Effect.forkIn(scope),
      Effect.asVoid,
    );

  // A projection read can fail after message.dispatch committed. A crash can also
  // leave the check between recording its observation and recording the send.
  const dispatched = Effect.fn("MatterWatchTurns.dispatched")(function* (
    command: string,
    result: "sent" | "failed" | "interrupted",
  ) {
    const [turn] = yield* sql<
      Pending & {
        receipt: string | null;
        matches: number | null;
        projected: number;
        started: number;
      }
    >`SELECT t.*,r.status AS receipt,
        r.aggregate_kind='thread' AND r.aggregate_id=t.thread_id AND r.command_type='message.dispatch' AS matches,
        EXISTS (SELECT 1 FROM orchestration_v2_projection_messages m WHERE m.message_id=t.message_id) AS projected,
        (s.last_run_at IS t.started_at OR EXISTS (
          SELECT 1 FROM matter_routine_reply_retries q WHERE q.retry_id=t.message_id
        )) AS started
      FROM matter_routine_watch_turns t JOIN scheduled_tasks s USING(task_id)
      LEFT JOIN orchestration_command_receipts r USING(command_id)
      WHERE t.command_id=${command} AND t.status='dispatching'`;
    if (!turn) return;
    const accepted =
      turn.receipt === null ? result === "sent" : turn.matches === 1 && turn.receipt === "accepted";
    const uncertain =
      turn.projected ||
      result === "sent" ||
      (turn.receipt === null
        ? result === "interrupted" && turn.started
        : !turn.matches || turn.receipt !== "rejected");
    const status = accepted ? "accepted" : uncertain ? "stale" : "dispatch_failed";
    yield* sql`UPDATE matter_routine_watch_turns SET status=${status},
      settled_at=${accepted ? null : DateTime.formatIso(yield* DateTime.now)}
      WHERE command_id=${command}`;
    if (status !== "dispatch_failed")
      yield* sql`DELETE FROM matter_routine_watch_attempt WHERE command_id=${command} AND task_id=${turn.task_id}`;
    const delivery = webhookDelivery(turn);
    if (delivery && result === "interrupted") {
      // A coalesced delivery left running would otherwise be dispatched again on restart.
      const counted = yield* sql`UPDATE scheduled_task_webhook_pending
        SET state=${status === "dispatch_failed" ? "failed" : "completed"}
        WHERE delivery_id=${delivery} AND task_id=${turn.task_id} AND state='running' RETURNING delivery_id`;
      if (counted.length)
        yield* sql`UPDATE scheduled_tasks SET run_count=run_count+1 WHERE task_id=${turn.task_id}`;
    }
    return { ...turn, status };
  });

  const resume = Effect.gen(function* () {
    const pending = yield* sql.withTransaction(
      Effect.gen(function* () {
        // Adopt the one in-flight message an older scheduler could retain, but only
        // for the same binding and a watch that existed at the time of dispatch.
        const legacy = yield* sql<{
          command_id: string;
        }>`INSERT OR IGNORE INTO matter_routine_watch_turns
        (task_id,bot_id,project_id,thread_id,task_updated_at,started_at,command_id,message_id,status)
        SELECT s.task_id,b.bot_id,s.project_id,s.thread_id,s.updated_at,s.last_run_at,
          'scheduled-task:' || substr(s.pending_outcome_message_id,length('scheduled-task-message:')+1),
          s.pending_outcome_message_id,'dispatching'
        FROM scheduled_tasks s JOIN matter_bot_routines b USING(task_id) JOIN matter_routine_watch w USING(task_id)
        WHERE s.pending_outcome_thread_id=s.thread_id AND w.checked_at>=s.last_run_at
          AND instr(s.pending_outcome_message_id,'scheduled-task-message:' || s.task_id || ':')=1
        UNION ALL
        SELECT s.task_id,b.bot_id,s.project_id,s.thread_id,s.updated_at,a.started_at,a.command_id,
          'scheduled-task-message:' || substr(a.command_id,length('scheduled-task:')+1),'dispatching'
        FROM scheduled_tasks s JOIN matter_bot_routines b USING(task_id)
          JOIN matter_routine_watch_attempt a USING(task_id) JOIN orchestration_command_receipts r USING(command_id)
        WHERE a.started_at=s.last_run_at AND r.status='accepted' AND r.aggregate_id=s.thread_id
        RETURNING command_id`;
        for (const row of legacy) yield* dispatched(row.command_id, "sent");
        yield* sql`UPDATE scheduled_tasks SET pending_outcome_thread_id=NULL,pending_outcome_message_id=NULL
        WHERE pending_outcome_message_id IS NOT NULL AND EXISTS (SELECT 1 FROM matter_routine_watch_turns t
          WHERE t.message_id=scheduled_tasks.pending_outcome_message_id AND t.task_id=scheduled_tasks.task_id)`;
        const interrupted = yield* sql<{
          command_id: string;
        }>`SELECT command_id FROM matter_routine_watch_turns WHERE settled_at IS NULL AND status='dispatching'`;
        for (const row of interrupted) yield* dispatched(row.command_id, "interrupted");
        return yield* sql<Pending>`SELECT * FROM matter_routine_watch_turns WHERE settled_at IS NULL AND status IN ('accepted','stale')`;
      }),
    );
    yield* Effect.forEach(pending, observe, { discard: true });
  });

  return { reserve, dispatched, observe, resume };
});
