import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE matter_bot_turns (run_id TEXT PRIMARY KEY, bot_id TEXT NOT NULL, day TEXT NOT NULL)`;
  yield* sql`CREATE INDEX matter_bot_turns_by_day ON matter_bot_turns(bot_id,day)`;
  yield* sql`ALTER TABLE scheduled_tasks ADD COLUMN bot_id TEXT`;
  yield* sql`CREATE TABLE matter_bot_router (id INTEGER PRIMARY KEY CHECK(id=1), cursor INTEGER NOT NULL, failed_sequence INTEGER, failures INTEGER NOT NULL DEFAULT 0)`;
  yield* sql`CREATE TABLE matter_bot_finished_runs (bot_id TEXT NOT NULL, run_id TEXT PRIMARY KEY, upkeep INTEGER NOT NULL)`;
  yield* sql`CREATE INDEX matter_bot_finished_runs_by_bot ON matter_bot_finished_runs(bot_id,upkeep)`;
});
