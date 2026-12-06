import type { ScheduledTask } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_turns (run_id TEXT PRIMARY KEY, bot_id TEXT NOT NULL, day TEXT NOT NULL)`;
        yield* sql`CREATE INDEX IF NOT EXISTS matter_bot_turns_by_day ON matter_bot_turns(bot_id,day)`;
        yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_router (id INTEGER PRIMARY KEY CHECK(id=1), cursor INTEGER NOT NULL, failed_sequence INTEGER, failures INTEGER NOT NULL DEFAULT 0)`;
        yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_finished_runs (bot_id TEXT NOT NULL, run_id TEXT PRIMARY KEY, upkeep INTEGER NOT NULL)`;
        yield* sql`CREATE INDEX IF NOT EXISTS matter_bot_finished_runs_by_bot ON matter_bot_finished_runs(bot_id,upkeep)`;
        yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_routines (task_id TEXT PRIMARY KEY NOT NULL REFERENCES scheduled_tasks(task_id) ON DELETE CASCADE, bot_id TEXT NOT NULL)`;
      }),
    );
  }),
);

export const routineBotId = (sql: SqlClient.SqlClient) =>
  sql`(SELECT bot_id FROM matter_bot_routines WHERE task_id = scheduled_tasks.task_id) AS matter_bot_id`;

export const saveRoutineBinding = (sql: SqlClient.SqlClient, task: ScheduledTask) =>
  task.botId
    ? sql`INSERT INTO matter_bot_routines(task_id,bot_id) VALUES(${task.id},${task.botId})
          ON CONFLICT(task_id) DO UPDATE SET bot_id=excluded.bot_id`
    : sql`DELETE FROM matter_bot_routines WHERE task_id=${task.id}`;
