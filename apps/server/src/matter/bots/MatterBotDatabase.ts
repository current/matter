import { createMemoryTables } from "./memory/MatterBotMemoryStore.ts";
import { createRecallTables } from "./matterBotRecall.ts";
import { createCardTables } from "./cards/cardStore.ts";
import { gmailBaseline } from "./gmail/matterRoutineGmail.ts";
import type {
  MatterRoutineGmailTrigger,
  MatterRoutineWatchTrigger,
} from "@t3tools/contracts/matterRoutineTriggers";
import { MatterRoutineInputFiles, type ScheduledTask } from "@t3tools/contracts/scheduledTask";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

// Install only for hosts with pinned files. Older schedulers also update last_run_status,
// but cannot reserve files. Consume the reservation in the same statement as the start.
export const ensureRoutineInputGuard = (sql: SqlClient.SqlClient) =>
  sql`CREATE TRIGGER IF NOT EXISTS matter_routine_inputs_require_files
    AFTER UPDATE OF last_run_status ON scheduled_tasks
    WHEN NEW.last_run_status='running' AND EXISTS (
      SELECT 1 FROM matter_routine_inputs WHERE task_id=NEW.task_id AND files_json<>'[]')
    BEGIN
      SELECT RAISE(ABORT,'This host cannot run a routine with saved inputs.') WHERE EXISTS (
        SELECT 1 FROM matter_routine_inputs WHERE task_id=NEW.task_id
          AND (dispatch_at IS NULL OR dispatch_at IS NOT NEW.last_run_at));
      UPDATE matter_routine_inputs SET dispatch_at=NULL WHERE task_id=NEW.task_id;
    END`;

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* createRecallTables(sql);
        yield* createMemoryTables(sql);
        yield* createCardTables(sql);
        yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_model_default (
          id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, selection_json TEXT NOT NULL
        )`;
        yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_primary (id INTEGER PRIMARY KEY CHECK(id=1), bot_id TEXT NOT NULL)`;
        yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_usage_parks (task_id TEXT PRIMARY KEY REFERENCES scheduled_tasks(task_id) ON DELETE CASCADE, resume TEXT NOT NULL)`;
        // A next run Matter moved off its schedule on purpose. It counts only while the task still
        // has that next run, so nothing has to clear it.
        yield* sql`CREATE TABLE IF NOT EXISTS matter_routine_holds (
          task_id TEXT PRIMARY KEY REFERENCES scheduled_tasks(task_id) ON DELETE CASCADE,
          until TEXT NOT NULL, saved_at TEXT NOT NULL)`;
        // Tasks parked before holds were recorded.
        yield* sql`INSERT OR IGNORE INTO matter_routine_holds(task_id,until,saved_at)
          SELECT task_id,resume,'' FROM matter_bot_usage_parks`;
        yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_turns (run_id TEXT PRIMARY KEY, bot_id TEXT NOT NULL, day TEXT NOT NULL)`;
        yield* sql`CREATE INDEX IF NOT EXISTS matter_bot_turns_by_day ON matter_bot_turns(bot_id,day)`;
        yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_router (id INTEGER PRIMARY KEY CHECK(id=1), cursor INTEGER NOT NULL, failed_sequence INTEGER, failures INTEGER NOT NULL DEFAULT 0)`;
        yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_finished_runs (bot_id TEXT NOT NULL, run_id TEXT PRIMARY KEY, upkeep INTEGER NOT NULL)`;
        yield* sql`CREATE INDEX IF NOT EXISTS matter_bot_finished_runs_by_bot ON matter_bot_finished_runs(bot_id,upkeep)`;
        // Keep literal reminders outside scheduled_tasks so a downgraded host cannot run them as prompts.
        // Terminal IDs survive retries, but their private text lives only in chat after delivery.
        yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_reminders(
          bot_id TEXT NOT NULL, id TEXT NOT NULL, project_id TEXT NOT NULL, revision INTEGER NOT NULL,
          text TEXT, due_at TEXT NOT NULL, check_at INTEGER, PRIMARY KEY (bot_id,id)
        )`;
        yield* sql`CREATE INDEX IF NOT EXISTS matter_bot_reminders_due ON matter_bot_reminders(check_at) WHERE check_at IS NOT NULL`;
        yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_routines (task_id TEXT PRIMARY KEY NOT NULL REFERENCES scheduled_tasks(task_id) ON DELETE CASCADE, bot_id TEXT NOT NULL)`;
        yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_routine_meta(task_id TEXT PRIMARY KEY REFERENCES matter_bot_routines(task_id) ON DELETE CASCADE, in_chat INTEGER NOT NULL DEFAULT 0)`;
        // The command each Run now request sent, whose receipt tells whether a repeat has already run.
        yield* sql`CREATE TABLE IF NOT EXISTS matter_routine_run_requests(
          task_id TEXT NOT NULL REFERENCES scheduled_tasks(task_id) ON DELETE CASCADE,
          request_id TEXT NOT NULL, command_id TEXT NOT NULL, started_at TEXT NOT NULL, PRIMARY KEY(task_id,request_id))`;
        yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_notify (bot_id TEXT PRIMARY KEY, level TEXT NOT NULL)`;
        // SQLite cannot extend the original status CHECK in place.
        const [legacy] = yield* sql`SELECT 1 FROM pragma_table_info('matter_bot_scratchpad')
          WHERE name='id' AND NOT EXISTS (SELECT 1 FROM pragma_table_info('matter_bot_scratchpad') WHERE name='due_at')`;
        if (legacy)
          yield* sql`ALTER TABLE matter_bot_scratchpad RENAME TO matter_bot_scratchpad_legacy`;
        yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_scratchpad(
          id TEXT PRIMARY KEY, bot_id TEXT NOT NULL, title TEXT NOT NULL, notes TEXT NOT NULL,
          status TEXT NOT NULL CHECK(status IN ('open','waiting','done','parked')), created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
          due_at TEXT, routine_id TEXT)`;
        if (legacy) {
          yield* sql`INSERT INTO matter_bot_scratchpad(id,bot_id,title,notes,status,created_at,updated_at)
            SELECT id,bot_id,title,notes,status,created_at,updated_at FROM matter_bot_scratchpad_legacy`;
          yield* sql`DROP TABLE matter_bot_scratchpad_legacy`;
        }
        yield* sql`CREATE INDEX IF NOT EXISTS matter_bot_scratchpad_by_bot ON matter_bot_scratchpad(bot_id,status,updated_at)`;
        yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_check_ins(bot_id TEXT PRIMARY KEY, message_id TEXT NOT NULL, started_at TEXT NOT NULL, failed INTEGER NOT NULL DEFAULT 0)`;
        // Files are version references, including when a deleted artifact needs replacing.
        yield* sql`CREATE TABLE IF NOT EXISTS matter_routine_inputs (
          task_id TEXT PRIMARY KEY NOT NULL REFERENCES scheduled_tasks(task_id) ON DELETE CASCADE,
          revision INTEGER NOT NULL, created_at TEXT NOT NULL, bot_id TEXT NOT NULL,
          project_id TEXT NOT NULL, thread_id TEXT NOT NULL, files_json TEXT NOT NULL, dispatch_at TEXT)`;
        const [pinned] =
          yield* sql`SELECT 1 FROM matter_routine_inputs WHERE files_json<>'[]' LIMIT 1`;
        if (pinned) yield* ensureRoutineInputGuard(sql);
        // Routine triggers layered on a scheduled task's own schedule.
        yield* sql`CREATE TABLE IF NOT EXISTS matter_routine_triggers (task_id TEXT PRIMARY KEY NOT NULL REFERENCES scheduled_tasks(task_id) ON DELETE CASCADE, trigger_json TEXT NOT NULL, secret TEXT)`;
        // A new page, extraction rule, bot, Gmail account or query starts a new baseline.
        yield* sql`CREATE TABLE IF NOT EXISTS matter_routine_watch (task_id TEXT PRIMARY KEY NOT NULL REFERENCES scheduled_tasks(task_id) ON DELETE CASCADE, target TEXT NOT NULL, value TEXT, etag TEXT, last_modified TEXT, checked_at TEXT, changed_at TEXT, failures INTEGER NOT NULL DEFAULT 0, error TEXT)`;
        // The observation itself lives in the scheduled message. Keep only its identity here.
        yield* sql`CREATE TABLE IF NOT EXISTS matter_routine_watch_turns (
          task_id TEXT NOT NULL REFERENCES matter_routine_watch(task_id) ON DELETE CASCADE,
          bot_id TEXT NOT NULL, project_id TEXT NOT NULL, thread_id TEXT NOT NULL,
          task_updated_at TEXT NOT NULL, started_at TEXT NOT NULL, command_id TEXT NOT NULL UNIQUE,
          message_id TEXT PRIMARY KEY, run_id TEXT, status TEXT NOT NULL, settled_at TEXT)`;
        yield* sql`CREATE INDEX IF NOT EXISTS matter_routine_watch_turns_by_task ON matter_routine_watch_turns(task_id,started_at DESC)`;
        yield* sql`CREATE INDEX IF NOT EXISTS matter_routine_watch_pending ON matter_routine_watch_turns(status)
          WHERE settled_at IS NULL`;
        yield* sql`CREATE INDEX IF NOT EXISTS matter_routine_watch_problems_by_task ON matter_routine_watch_turns(task_id,started_at DESC)
          WHERE status NOT IN ('dispatching','accepted','completed')`;
        yield* sql`CREATE TABLE IF NOT EXISTS matter_routine_reply_retries (
          source_id TEXT PRIMARY KEY NOT NULL REFERENCES matter_routine_watch_turns(message_id) ON DELETE CASCADE,
          retry_id TEXT NOT NULL UNIQUE REFERENCES matter_routine_watch_turns(message_id) ON DELETE CASCADE)`;
        yield* sql`CREATE TABLE IF NOT EXISTS matter_routine_webhook_replays (task_id TEXT NOT NULL, fingerprint TEXT NOT NULL, seen_at TEXT NOT NULL, PRIMARY KEY(task_id,fingerprint))`;
        yield* sql`CREATE TABLE IF NOT EXISTS matter_routine_events (id INTEGER PRIMARY KEY CHECK(id=1), cursor INTEGER NOT NULL)`;
        yield* sql`CREATE TABLE IF NOT EXISTS matter_routine_pull_requests (pr_key TEXT PRIMARY KEY NOT NULL, state TEXT NOT NULL)`;
        yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_computers (bot_id TEXT PRIMARY KEY, controller TEXT, site TEXT, egress_environment TEXT)`;
        // When the current sign-in hold began, so a snooze of one hold never quiets the next.
        const computerColumns = yield* sql<{
          name: string;
        }>`PRAGMA table_info(matter_bot_computers)`;
        if (!computerColumns.some((column) => column.name === "site_at"))
          yield* sql`ALTER TABLE matter_bot_computers ADD COLUMN site_at TEXT`;
        // The chat whose work met the sign-in, told once it is done.
        if (!computerColumns.some((column) => column.name === "site_thread"))
          yield* sql`ALTER TABLE matter_bot_computers ADD COLUMN site_thread TEXT`;
        // The source message survives hiding and rollback. Purging its chat drops the receipt.
        yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_assignments (
          id TEXT PRIMARY KEY, environment_id TEXT NOT NULL,
          source_bot_id TEXT NOT NULL, source_project_id TEXT NOT NULL, source_thread_id TEXT NOT NULL,
          source_message_id TEXT NOT NULL REFERENCES orchestration_v2_projection_messages(message_id) ON DELETE CASCADE,
          source_run_id TEXT NOT NULL, brief_digest TEXT NOT NULL,
          target_bot_id TEXT NOT NULL, target_name TEXT NOT NULL, target_handle TEXT NOT NULL,
          target_project_id TEXT NOT NULL, target_thread_id TEXT NOT NULL, target_instance_id TEXT NOT NULL,
          message_id TEXT NOT NULL UNIQUE, delivery_digest TEXT NOT NULL, target_run_id TEXT,
          dispatch TEXT NOT NULL, created_at TEXT NOT NULL,
          UNIQUE(source_message_id,environment_id,source_thread_id))`;
        yield* sql`CREATE INDEX IF NOT EXISTS matter_bot_assignments_by_chat
          ON matter_bot_assignments(environment_id,source_bot_id,source_thread_id,source_project_id,created_at DESC)`;
        // Each discussion has its own room ID and deliveries. Only the root has members.
        yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_room_routing (room_id TEXT PRIMARY KEY, responder TEXT NOT NULL)`;
        yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_reactions (
          owner TEXT NOT NULL, chat TEXT NOT NULL, message_id TEXT NOT NULL, emoji TEXT NOT NULL,
          actor TEXT NOT NULL, sent_at TEXT NOT NULL,
          PRIMARY KEY(owner,chat,message_id,emoji,actor)
        ) WITHOUT ROWID`;
        yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_room_readers (room_id TEXT NOT NULL, viewer TEXT NOT NULL, seq INTEGER NOT NULL, PRIMARY KEY (room_id,viewer))`;
        yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_rooms (id TEXT PRIMARY KEY, title TEXT NOT NULL, member_ids TEXT NOT NULL, state TEXT NOT NULL, max_messages INTEGER NOT NULL, max_rounds INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0, round_base INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, archived_at TEXT)`;
        yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_room_discussions (
          room_id TEXT PRIMARY KEY, root_id TEXT NOT NULL, nonce TEXT UNIQUE NOT NULL,
          original_title TEXT NOT NULL, original_revision INTEGER NOT NULL, CHECK(room_id != root_id)
        )`;
        yield* sql`CREATE INDEX IF NOT EXISTS matter_bot_discussions_by_root ON matter_bot_room_discussions(root_id)`;
        yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_room_controls (room_id TEXT PRIMARY KEY, revision INTEGER NOT NULL, held_bot_ids TEXT NOT NULL)`;
        yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_room_retries (delivery_id TEXT PRIMARY KEY, room_id TEXT NOT NULL, bot_id TEXT NOT NULL, replacement_id TEXT NOT NULL UNIQUE)`;
        yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_room_messages (id TEXT PRIMARY KEY, room_id TEXT NOT NULL, seq INTEGER NOT NULL, speaker TEXT NOT NULL, text TEXT NOT NULL, parent_id TEXT, depth INTEGER NOT NULL, recipients TEXT NOT NULL, source TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, UNIQUE(room_id,seq))`;
        yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_room_files (message_id TEXT PRIMARY KEY, files TEXT NOT NULL)`;
        yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_room_deliveries (id TEXT PRIMARY KEY, room_id TEXT NOT NULL, message_id TEXT NOT NULL, bot_id TEXT NOT NULL, state TEXT NOT NULL, thread_id TEXT, run_id TEXT, created_at TEXT NOT NULL, UNIQUE(message_id,bot_id))`;
        yield* sql`CREATE INDEX IF NOT EXISTS matter_bot_room_deliveries_by_state ON matter_bot_room_deliveries(room_id,state)`;
        yield* sql`CREATE INDEX IF NOT EXISTS matter_bot_room_deliveries_by_run ON matter_bot_room_deliveries(run_id)`;
        yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_room_goal_turns (
          message_id TEXT NOT NULL, room_id TEXT NOT NULL, bot_id TEXT NOT NULL,
          coordinator INTEGER NOT NULL, expected_revision TEXT NOT NULL, waiting INTEGER NOT NULL, answer_id TEXT,
          PRIMARY KEY(message_id,bot_id))`;
        yield* sql`CREATE INDEX IF NOT EXISTS matter_bot_room_goal_heads ON matter_bot_room_goal_turns(room_id) WHERE coordinator=1`;
        yield* sql`CREATE INDEX IF NOT EXISTS matter_bot_room_goal_waiting ON matter_bot_room_goal_turns(room_id) WHERE waiting=1`;
        yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_room_seen (room_id TEXT NOT NULL, bot_id TEXT NOT NULL, seq INTEGER NOT NULL, PRIMARY KEY(room_id,bot_id))`;
        yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_room_router (id INTEGER PRIMARY KEY CHECK(id=1), cursor INTEGER NOT NULL)`;
      }),
    );
  }),
);

const watchTurn = (sql: SqlClient.SqlClient, problem: boolean) =>
  sql`(SELECT json_object('startedAt',t.started_at,'threadId',t.thread_id,'messageId',t.message_id,
                        'runId',t.run_id,'status',t.status
                        ${
                          problem
                            ? sql`, 'retryTurn', json((SELECT json_object(
                          'startedAt',r.started_at,'threadId',r.thread_id,'messageId',r.message_id,
                          'runId',r.run_id,'status',r.status)
                          FROM matter_routine_reply_retries q JOIN matter_routine_watch_turns r ON r.message_id=q.retry_id
                          WHERE q.source_id=t.message_id AND r.task_id=t.task_id AND r.bot_id=t.bot_id
                            AND r.thread_id=t.thread_id AND r.project_id=t.project_id))`
                            : sql``
                        })
       FROM matter_routine_watch_turns t JOIN matter_bot_routines b USING(task_id,bot_id)
       WHERE t.task_id=scheduled_tasks.task_id AND t.thread_id=scheduled_tasks.thread_id
         AND t.project_id=scheduled_tasks.project_id
         AND NOT EXISTS (SELECT 1 FROM matter_routine_reply_retries q WHERE q.retry_id=t.message_id)
         ${problem ? sql`AND t.status NOT IN ('dispatching','accepted','completed')` : sql``}
       ORDER BY t.started_at DESC,t.rowid DESC LIMIT 1)`;

/** Fork columns for a `scheduled_tasks` select. */
export const routineColumns = (sql: SqlClient.SqlClient) =>
  sql`(SELECT bot_id FROM matter_bot_routines WHERE task_id = scheduled_tasks.task_id) AS matter_bot_id,
 (SELECT in_chat FROM matter_bot_routine_meta WHERE task_id=scheduled_tasks.task_id) AS matter_in_chat,
      (SELECT json_object('revision',i.revision,'files',i.files_json,'matches',
          i.created_at=scheduled_tasks.created_at AND i.project_id=scheduled_tasks.project_id
          AND i.thread_id IS scheduled_tasks.thread_id AND
          i.bot_id IS (SELECT b.bot_id FROM matter_bot_routines b WHERE b.task_id=i.task_id))
        FROM matter_routine_inputs i WHERE i.task_id=scheduled_tasks.task_id) AS matter_inputs_json,
      (SELECT trigger_json FROM matter_routine_triggers WHERE task_id = scheduled_tasks.task_id) AS matter_trigger_json,
      (SELECT secret IS NOT NULL FROM matter_routine_triggers WHERE task_id = scheduled_tasks.task_id) AS matter_trigger_secret,
      (SELECT json_object('checkedAt',checked_at,'changedAt',changed_at,'preview',substr(value,1,280),'failures',failures,'error',error)
        FROM matter_routine_watch WHERE task_id = scheduled_tasks.task_id) AS matter_watch_json,
      ${watchTurn(sql, false)} AS matter_watch_turn,
      ${watchTurn(sql, true)} AS matter_watch_problem`;

export interface RoutineColumns {
  readonly matter_inputs_json?: string | null;
  readonly matter_trigger_json?: string | null;
  readonly matter_trigger_secret?: number | null;
  readonly matter_watch_json?: string | null;
  readonly matter_watch_turn?: string | null;
  readonly matter_watch_problem?: string | null;
}

const parse = (text: string | null | undefined): unknown => {
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

const isInputFiles = Schema.is(MatterRoutineInputFiles);
function routineInputs(json: string): NonNullable<ScheduledTask["matterInputs"]> {
  const row = parse(json) as { revision?: number; files?: string; matches?: number } | undefined;
  const files = parse(row?.files);
  const revision = row?.revision;
  if (!Number.isSafeInteger(revision) || !revision || revision < 1)
    return { revision: 0, files: [], invalid: true };
  if (!isInputFiles(files) || (files.length > 0 && row?.matches !== 1))
    return { revision, files: [], invalid: true };
  return { revision, files };
}

/** Task fields from the fork columns; the task schema validates them. */
export const decodeRoutineColumns = (row: RoutineColumns) => {
  const trigger = parse(row.matter_trigger_json) as Record<string, unknown> | undefined;
  const state = parse(row.matter_watch_json);
  const lastTurn = parse(row.matter_watch_turn);
  type Turn = NonNullable<NonNullable<ScheduledTask["matterWatch"]>["lastProblem"]>;
  const problem = parse(row.matter_watch_problem) as
    | (Turn & { retryTurn?: Turn | null })
    | undefined;
  const { retryTurn, ...lastProblem } = problem ?? {};
  const retry =
    (trigger?.type === "watch" || trigger?.type === "gmail") &&
    problem?.runId &&
    (problem.status === "failed" || problem.status === "interrupted")
      ? { sourceMessageId: problem.messageId, ...(retryTurn ? { turn: retryTurn } : {}) }
      : null;
  const watch = state && {
    ...state,
    ...(lastTurn ? { lastTurn } : {}),
    ...(problem ? { lastProblem } : {}),
    ...(retry ? { retry } : {}),
  };
  return {
    ...(row.matter_inputs_json != null
      ? { matterInputs: routineInputs(row.matter_inputs_json) }
      : {}),
    ...(trigger
      ? {
          matterTrigger:
            trigger.type === "webhook"
              ? { ...trigger, hasBearerSecret: row.matter_trigger_secret === 1 }
              : trigger,
        }
      : {}),
    ...(watch && (lastTurn || trigger?.type === "watch" || trigger?.type === "gmail")
      ? { matterWatch: trigger?.type === "gmail" ? { ...watch, preview: null } : watch }
      : {}),
  };
};

const encodeTrigger = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

export const watchTarget = (
  trigger: MatterRoutineWatchTrigger | MatterRoutineGmailTrigger,
  botId: ScheduledTask["botId"],
) =>
  trigger.type === "gmail"
    ? encodeTrigger({ botId, email: trigger.email, query: trigger.query || undefined })
    : encodeTrigger({ url: trigger.url, extract: trigger.extract });

// Timed and event routines share the turn ledger without recording a check or a value.
// Its parent owns the history, so changing the destination or trigger drops old evidence.
export const routineTarget = (task: ScheduledTask) =>
  encodeTrigger([
    task.botId,
    task.projectId,
    task.threadId,
    task.schedule.type,
    task.matterTrigger ?? null,
  ]);

/** `secret` undefined keeps the stored one. */
export const saveRoutineBinding = Effect.fn("MatterBotDatabase.saveRoutineBinding")(function* (
  sql: SqlClient.SqlClient,
  task: ScheduledTask,
  secret?: string | null,
) {
  if (task.botId)
    yield* sql`INSERT INTO matter_bot_routines(task_id,bot_id) VALUES(${task.id},${task.botId})
          ON CONFLICT(task_id) DO UPDATE SET bot_id=excluded.bot_id`;
  else yield* sql`DELETE FROM matter_bot_routines WHERE task_id=${task.id}`;
  if (task.botId)
    yield* sql`INSERT INTO matter_bot_routine_meta(task_id,in_chat) VALUES(${task.id},${task.inChat ? 1 : 0})
    ON CONFLICT(task_id) DO UPDATE SET in_chat=excluded.in_chat`;
  const trigger = task.matterTrigger;
  if (!trigger) {
    yield* sql`DELETE FROM matter_routine_triggers WHERE task_id=${task.id}`;
  } else {
    const stored =
      trigger.type === "webhook" ? (({ hasBearerSecret: _, ...rest }) => rest)(trigger) : trigger;
    const json = encodeTrigger(stored);
    yield* sql`INSERT INTO matter_routine_triggers(task_id,trigger_json,secret) VALUES(${task.id},${json},${secret ?? null})
      ON CONFLICT(task_id) DO UPDATE SET trigger_json=excluded.trigger_json,
        secret=CASE WHEN ${secret === undefined ? 1 : 0}=1 THEN matter_routine_triggers.secret ELSE excluded.secret END`;
  }
  if (trigger?.type === "watch" || trigger?.type === "gmail") {
    const target = watchTarget(trigger, task.botId);
    yield* sql`DELETE FROM matter_routine_watch WHERE task_id=${task.id} AND target<>${target}`;
    if (trigger.type === "gmail") {
      // Start at save time, without reading mail or losing arrivals before the first poll.
      yield* sql`INSERT OR IGNORE INTO matter_routine_watch(task_id,target,value)
        VALUES(${task.id},${target},${gmailBaseline(task.updatedAt)})`;
    }
  } else if (task.botId) {
    yield* sql`DELETE FROM matter_routine_watch WHERE task_id=${task.id} AND target<>${routineTarget(task)}`;
  } else {
    yield* sql`DELETE FROM matter_routine_watch WHERE task_id=${task.id}`;
  }
});
