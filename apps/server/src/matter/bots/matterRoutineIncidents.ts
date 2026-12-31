import { MatterRoutineIncident } from "@t3tools/contracts/matterRoutineTriggers";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { currentFixedTimeSlot } from "../../scheduledTasks/Schedule.ts";
import { routineTarget } from "./MatterBotDatabase.ts";

const retained = 16;

// The watch owns the target and cascades on a source change, just as for turns.
// A page's target can stay the same across a change of bot or destination.
export const create = Effect.fn("MatterRoutineIncidents.create")(function* (
  sql: SqlClient.SqlClient,
) {
  yield* sql`CREATE TABLE IF NOT EXISTS matter_routine_incidents (
    id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(16)))),
    task_id TEXT NOT NULL REFERENCES matter_routine_watch(task_id) ON DELETE CASCADE,
    created_at TEXT NOT NULL, bot_id TEXT NOT NULL, project_id TEXT NOT NULL, thread_id TEXT NOT NULL,
    kind TEXT NOT NULL, occurred_at TEXT NOT NULL, observed_at TEXT NOT NULL,
    count INTEGER NOT NULL DEFAULT 1, recovered_at TEXT, last_check_at TEXT)`;
  yield* sql`CREATE INDEX IF NOT EXISTS matter_routine_incidents_by_task ON matter_routine_incidents(task_id)`;
  yield* sql`CREATE UNIQUE INDEX IF NOT EXISTS matter_routine_missed_slot
    ON matter_routine_incidents(task_id, occurred_at) WHERE kind='missed'`;
  yield* sql`CREATE UNIQUE INDEX IF NOT EXISTS matter_routine_open_check
    ON matter_routine_incidents(task_id, created_at, bot_id, project_id, thread_id, kind)
    WHERE kind<>'missed' AND recovered_at IS NULL`;
});

export const column = (sql: SqlClient.SqlClient) =>
  sql`(SELECT json_object('id',i.id,'kind',i.kind,'occurredAt',i.occurred_at,'observedAt',i.observed_at,
                          'count',i.count,'recoveredAt',i.recovered_at)
       FROM matter_routine_incidents i JOIN matter_bot_routines b USING(task_id,bot_id)
       WHERE i.task_id=scheduled_tasks.task_id AND i.created_at=scheduled_tasks.created_at
         AND i.thread_id=scheduled_tasks.thread_id AND i.project_id=scheduled_tasks.project_id
       ORDER BY i.rowid DESC LIMIT 1) AS matter_incident_json`;

export const decode = Schema.decodeUnknownOption(Schema.fromJsonString(MatterRoutineIncident));

const binding = (sql: SqlClient.SqlClient, task: ScheduledTask) =>
  sql`created_at=${task.createdAt} AND bot_id IS ${task.botId ?? null}
    AND project_id=${task.projectId} AND thread_id IS ${task.threadId}`;

export const clearRebound = (sql: SqlClient.SqlClient, task: ScheduledTask) =>
  sql`DELETE FROM matter_routine_incidents WHERE task_id=${task.id} AND NOT (${binding(sql, task)})`;

// Runs inside the guarded schedule or watch transaction, never on turn completion.
const insert = Effect.fn("MatterRoutineIncidents.insert")(function* (
  sql: SqlClient.SqlClient,
  task: ScheduledTask,
  kind: MatterRoutineIncident["kind"],
  occurredAt: string,
  observedAt: string,
) {
  yield* sql`INSERT INTO matter_routine_incidents
    (task_id,created_at,bot_id,project_id,thread_id,kind,occurred_at,observed_at,last_check_at)
    VALUES(${task.id},${task.createdAt},${task.botId ?? null},${task.projectId},${task.threadId},
           ${kind},${occurredAt},${observedAt},${kind === "missed" ? null : occurredAt})
    ON CONFLICT(task_id,occurred_at) WHERE kind='missed' DO NOTHING
    ON CONFLICT(task_id,created_at,bot_id,project_id,thread_id,kind)
      WHERE kind<>'missed' AND recovered_at IS NULL
      DO UPDATE SET count=count+1,observed_at=excluded.observed_at,last_check_at=excluded.last_check_at
      WHERE last_check_at IS NOT excluded.last_check_at`;
  yield* sql`DELETE FROM matter_routine_incidents WHERE rowid IN (
    SELECT rowid FROM matter_routine_incidents WHERE task_id=${task.id}
    ORDER BY rowid DESC LIMIT -1 OFFSET ${retained})`;
});

export const missed = Effect.fn("MatterRoutineIncidents.missed")(function* (
  sql: SqlClient.SqlClient,
  task: ScheduledTask,
  observedAt: string,
) {
  if (!task.botId || !task.threadId || !task.nextRunAt || task.schedule.type !== "fixed_time")
    return;
  // An unavailable bot can move next_run_at to a retry time outside the schedule.
  const due = DateTime.makeZonedUnsafe(task.nextRunAt, { timeZone: DateTime.zoneMakeLocal() });
  const slot = currentFixedTimeSlot(task.schedule, due);
  if (!slot || DateTime.toEpochMillis(slot) !== DateTime.toEpochMillis(due)) return;
  yield* sql`INSERT OR IGNORE INTO matter_routine_watch(task_id,target) VALUES(${task.id},${routineTarget(task)})`;
  yield* insert(sql, task, "missed", task.nextRunAt, observedAt);
});

// A restart can advance a future slot that elapsed while an earlier run was interrupted.
export function reschedule(sql: SqlClient.SqlClient, task: ScheduledTask, now: DateTime.DateTime) {
  const guard = sql`AND enabled=1 AND created_at=${task.createdAt} AND updated_at=${task.updatedAt}
    AND project_id=${task.projectId} AND thread_id IS ${task.threadId}
    AND EXISTS (SELECT 1 FROM matter_bot_routines WHERE task_id=${task.id} AND bot_id=${task.botId ?? null})`;
  const record = <E>(update: Effect.Effect<ReadonlyArray<unknown>, E>) =>
    sql.withTransaction(
      update.pipe(
        Effect.tap((rows) =>
          rows.length ? missed(sql, task, DateTime.formatIso(now)) : Effect.void,
        ),
      ),
    );
  return { guard, record };
}

export const checked = Effect.fn("MatterRoutineIncidents.checked")(function* (
  sql: SqlClient.SqlClient,
  task: ScheduledTask,
  checkedAt: string,
  failed: boolean,
) {
  if (!task.botId || !task.threadId) return;
  const kind = task.matterTrigger?.type === "gmail" ? "gmail_check_failed" : "page_check_failed";
  const open = sql`task_id=${task.id} AND ${binding(sql, task)} AND kind=${kind} AND recovered_at IS NULL`;
  const now = DateTime.formatIso(yield* DateTime.now);
  if (!failed) {
    yield* sql`UPDATE matter_routine_incidents SET recovered_at=${now} WHERE ${open}`;
    return;
  }
  yield* insert(sql, task, kind, checkedAt, now);
});
