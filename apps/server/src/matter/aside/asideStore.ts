// @effect-diagnostics nodeBuiltinImport:off -- Aside keeps its chats in local SQLite files, read here read-only.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import * as Schema from "effect/Schema";

/**
 * Read-only access to Aside's own databases for the signed-in account: `state.db` (one row per
 * chat) and `bayside.sqlite` (each chat's event log). Every call opens its own read-only
 * connection and closes it at once, so Aside never waits on a transaction of ours.
 */

export class AsideStoreUnavailable extends Schema.TaggedError<AsideStoreUnavailable>()(
  "AsideStoreUnavailable",
  { detail: Schema.String },
) {}

export interface AsideSessionRow {
  readonly id: string;
  readonly title: string;
  readonly status: string;
  readonly trigger: unknown;
  readonly model: unknown;
  readonly ephemeral: boolean;
  readonly incognito: boolean;
  readonly agentId: string | null;
  /** Unix seconds. */
  readonly readAt: number | null;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface AsideTurnSummary {
  readonly status: string | null;
  readonly open: boolean;
  readonly startSeq: number;
  /** An `ask_user_question` in the open turn without its result. */
  readonly waitingOnQuestion: boolean;
}

export interface AsideEventRow {
  readonly seq: number;
  /** Epoch milliseconds. */
  readonly at: number;
  readonly kind: string;
  readonly body: unknown;
}

const ASIDE_ROOT = NodePath.join(NodeOS.homedir(), ".aside");
const BUSY_TIMEOUT_MS = 250;

/** The account directory the CLI uses (`currentAccountId` in `~/.aside/accounts.json`). */
function asideAccountDir(root = ASIDE_ROOT): string {
  let accountId = 0;
  try {
    const parsed: unknown = JSON.parse(
      NodeFS.readFileSync(NodePath.join(root, "accounts.json"), "utf8"),
    );
    const current =
      typeof parsed === "object" && parsed !== null
        ? Reflect.get(parsed, "currentAccountId")
        : undefined;
    if (typeof current === "number" && Number.isSafeInteger(current) && current >= 0) {
      accountId = current;
    }
  } catch {
    // No accounts file: the CLI falls back to the first account too.
  }
  return NodePath.join(root, "u", String(accountId));
}

function read<A>(file: string, query: (db: NodeSqlite.DatabaseSync) => A): A {
  if (!NodeFS.existsSync(file)) {
    throw new AsideStoreUnavailable({
      detail: `${NodePath.basename(file)} was not found in Aside's data.`,
    });
  }
  let db: NodeSqlite.DatabaseSync;
  try {
    db = new NodeSqlite.DatabaseSync(file, { readOnly: true });
    db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
  } catch (cause) {
    throw new AsideStoreUnavailable({
      detail: `Could not open ${NodePath.basename(file)}: ${String(cause)}`,
    });
  }
  try {
    return query(db);
  } catch (cause) {
    throw new AsideStoreUnavailable({
      detail: `Could not read ${NodePath.basename(file)}: ${String(cause)}`,
    });
  } finally {
    db.close();
  }
}

function parseJson(value: unknown): unknown {
  if (typeof value !== "string") return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

const num = (value: unknown): number | null =>
  typeof value === "number" ? value : typeof value === "bigint" ? Number(value) : null;

const SESSION_COLUMNS =
  "id, title, status, trigger, model, ephemeral, incognito, agent_id, read_at, created_at, updated_at";

function sessionRow(row: Record<string, unknown>): AsideSessionRow {
  return {
    id: String(row.id),
    title: typeof row.title === "string" ? row.title : "",
    status: typeof row.status === "string" ? row.status : "",
    trigger: parseJson(row.trigger),
    model: parseJson(row.model),
    ephemeral: num(row.ephemeral) === 1,
    incognito: num(row.incognito) === 1,
    agentId: typeof row.agent_id === "string" && row.agent_id.length > 0 ? row.agent_id : null,
    readAt: num(row.read_at),
    createdAt: num(row.created_at) ?? 0,
    updatedAt: num(row.updated_at) ?? 0,
  };
}

export function makeAsideStore(accountDir: () => string = () => asideAccountDir()) {
  const stateDb = () => NodePath.join(accountDir(), "state.db");
  const eventsDb = () => NodePath.join(accountDir(), "bayside.sqlite");

  /** Top-level chats that are not archived, newest activity first. */
  const listSessions = (): ReadonlyArray<AsideSessionRow> =>
    read(stateDb(), (db) =>
      db
        .prepare(
          `SELECT ${SESSION_COLUMNS} FROM sessions
           WHERE parent_id IS NULL AND archived_at IS NULL
           ORDER BY updated_at DESC`,
        )
        .all()
        .map(sessionRow),
    );

  /** One chat, archived or not; null when Aside has no such chat or it is a subagent's. */
  const getSession = (id: string): AsideSessionRow | null =>
    read(stateDb(), (db) => {
      const row = db
        .prepare(`SELECT ${SESSION_COLUMNS} FROM sessions WHERE id = ? AND parent_id IS NULL`)
        .get(id);
      return row === undefined ? null : sessionRow(row);
    });

  /** Each chat's newest turn, keyed by session id. */
  const latestTurns = (ids: ReadonlyArray<string>): ReadonlyMap<string, AsideTurnSummary> =>
    read(eventsDb(), (db) => {
      const out = new Map<string, AsideTurnSummary>();
      const latest = db.prepare(
        `SELECT status, end_seq, start_seq FROM bayside_turns
         WHERE session = ? ORDER BY start_seq DESC LIMIT 1`,
      );
      const asks = db.prepare(
        `SELECT body FROM bayside_events
         WHERE session = ? AND seq >= ? AND kind = 'message' AND instr(body, '"ask_user_question"') > 0`,
      );
      for (const id of ids) {
        const row = latest.get(id);
        if (row === undefined) continue;
        const startSeq = num(row.start_seq) ?? 0;
        const open = row.end_seq === null;
        out.set(id, {
          status: typeof row.status === "string" ? row.status : null,
          open,
          startSeq,
          waitingOnQuestion: open && hasUnansweredAsk(asks.all(id, startSeq)),
        });
      }
      return out;
    });

  /** Aside's last event sequence number for a chat, or null when it has no event log. */
  const revision = (id: string): number | null =>
    read(eventsDb(), (db) =>
      num(db.prepare("SELECT last_seq FROM bayside_sessions WHERE session = ?").get(id)?.last_seq),
    );

  /** A chat's whole event log in order, with the revision it was read at. */
  const events = (
    id: string,
  ): { readonly rev: number; readonly events: ReadonlyArray<AsideEventRow> } | null =>
    read(eventsDb(), (db) => {
      const rev = num(
        db.prepare("SELECT last_seq FROM bayside_sessions WHERE session = ?").get(id)?.last_seq,
      );
      if (rev === null) return null;
      const rows = db
        .prepare(
          "SELECT seq, at, kind, body FROM bayside_events WHERE session = ? AND seq <= ? ORDER BY seq",
        )
        .all(id, rev)
        .map((row) => ({
          seq: num(row.seq) ?? 0,
          at: num(row.at) ?? 0,
          kind: String(row.kind),
          body: parseJson(row.body),
        }));
      return { rev, events: rows };
    });

  /** Whether both databases can be opened. */
  const available = (): boolean => {
    try {
      read(stateDb(), (db) => db.prepare("SELECT 1").get());
      read(eventsDb(), (db) => db.prepare("SELECT 1").get());
      return true;
    } catch {
      return false;
    }
  };

  return { listSessions, getSession, latestTurns, revision, events, available };
}

export type AsideStore = ReturnType<typeof makeAsideStore>;

function hasUnansweredAsk(rows: ReadonlyArray<Record<string, unknown>>): boolean {
  const asked = new Set<string>();
  const answered = new Set<string>();
  for (const row of rows) {
    const message = Reflect.get(Object(parseJson(row.body)), "message");
    const role = Reflect.get(Object(message), "role");
    if (role === "toolResult") {
      const id = Reflect.get(Object(message), "toolCallId");
      if (typeof id === "string") answered.add(id);
      continue;
    }
    const content = Reflect.get(Object(message), "content");
    if (role !== "assistant" || !Array.isArray(content)) continue;
    for (const block of content) {
      const id = Reflect.get(Object(block), "id");
      if (Reflect.get(Object(block), "name") === "ask_user_question" && typeof id === "string") {
        asked.add(id);
      }
    }
  }
  return [...asked].some((id) => !answered.has(id));
}
