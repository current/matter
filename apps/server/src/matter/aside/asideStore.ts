// oxlint-disable effecttsgo/node-builtin-import -- Aside keeps its chats in local SQLite files, read here read-only.
import * as NodeCrypto from "node:crypto";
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
  readonly parentId: string | null;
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

/** A file in a chat's own folder, as an answer may link or embed it. */
export interface AsideSessionFile {
  /** Resolved, inside the chat's folder. */
  readonly path: string;
  readonly name: string;
  /** sha256 of its bytes, hex. */
  readonly hash: string;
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

/** The account the CLI uses (`currentAccountId` in `~/.aside/accounts.json`). */
export function currentAsideAccountId(root = ASIDE_ROOT): number {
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
  return accountId;
}

function asideAccountDir(root = ASIDE_ROOT): string {
  return NodePath.join(root, "u", String(currentAsideAccountId(root)));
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
  "id, parent_id, title, status, trigger, model, ephemeral, incognito, agent_id, read_at, created_at, updated_at";

function sessionRow(row: Record<string, unknown>): AsideSessionRow {
  return {
    id: String(row.id),
    parentId: typeof row.parent_id === "string" && row.parent_id.length > 0 ? row.parent_id : null,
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

// A subagent's log is keyed `<parent>/<child>` under its root chat; a top-level chat's by its id.
const LOG_KEY_SQL = `SELECT session FROM bayside_sessions
  WHERE session = ?1 OR (length(session) > length(?1) AND substr(session, -length(?1) - 1) = '/' || ?1)
  ORDER BY length(session) LIMIT 1`;

const MEDIA_KEY_PATTERN = /^media\/[0-9a-f]{64}$/;
const SESSION_FILE_MAX_BYTES = 32 * 1024 * 1024;
const FILE_HASH_CACHE_LIMIT = 500;

export function makeAsideStore(accountDir: () => string = () => asideAccountDir()) {
  const stateDb = () => NodePath.join(accountDir(), "state.db");
  const eventsDb = () => NodePath.join(accountDir(), "bayside.sqlite");

  const logKey = (db: NodeSqlite.DatabaseSync, id: string): string | null => {
    const row = db.prepare(LOG_KEY_SQL).get(id);
    return typeof row?.session === "string" ? row.session : null;
  };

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

  /** One chat or subagent, archived or not; null when Aside has no such session. */
  const getSession = (id: string): AsideSessionRow | null =>
    read(stateDb(), (db) => {
      const row = db.prepare(`SELECT ${SESSION_COLUMNS} FROM sessions WHERE id = ?`).get(id);
      return row === undefined ? null : sessionRow(row);
    });

  /** A session's subagents, oldest first. */
  const listChildren = (parentId: string): ReadonlyArray<AsideSessionRow> =>
    read(stateDb(), (db) =>
      db
        .prepare(`SELECT ${SESSION_COLUMNS} FROM sessions WHERE parent_id = ? ORDER BY created_at`)
        .all(parentId)
        .map(sessionRow),
    );

  /** Each session's newest turn, keyed by session id. */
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
        const key = logKey(db, id);
        const row = key === null ? undefined : latest.get(key);
        if (key === null || row === undefined) continue;
        const startSeq = num(row.start_seq) ?? 0;
        const open = row.end_seq === null;
        out.set(id, {
          status: typeof row.status === "string" ? row.status : null,
          open,
          startSeq,
          waitingOnQuestion: open && hasUnansweredAsk(asks.all(key, startSeq)),
        });
      }
      return out;
    });

  /**
   * The sum of the sessions' last event sequence numbers. Each only grows, so the sum changes
   * whenever any of them does: a parent's revision covers its subagents' progress too.
   */
  const revision = (ids: ReadonlyArray<string>): number =>
    read(eventsDb(), (db) => {
      const lastSeq = db.prepare("SELECT last_seq FROM bayside_sessions WHERE session = ?");
      let total = 0;
      for (const id of ids) {
        const key = logKey(db, id);
        if (key !== null) total += num(lastSeq.get(key)?.last_seq) ?? 0;
      }
      return total;
    });

  /** A session's whole event log in order. */
  const events = (id: string): ReadonlyArray<AsideEventRow> =>
    read(eventsDb(), (db) => {
      const key = logKey(db, id);
      if (key === null) return [];
      return db
        .prepare("SELECT seq, at, kind, body FROM bayside_events WHERE session = ? ORDER BY seq")
        .all(key)
        .map((row) => ({
          seq: num(row.seq) ?? 0,
          at: num(row.at) ?? 0,
          kind: String(row.kind),
          body: parseJson(row.body),
        }));
    });

  /** An image a session's log refers to (`media/<sha256>`), or null when it has no such image. */
  const media = (id: string, ref: string): Uint8Array | null => {
    if (!MEDIA_KEY_PATTERN.test(ref)) return null;
    return read(eventsDb(), (db) => {
      const key = logKey(db, id);
      if (key === null) return null;
      const owned = db
        .prepare("SELECT 1 AS ok FROM bayside_media_refs WHERE key = ? AND session = ? LIMIT 1")
        .get(ref, key);
      if (owned === undefined) return null;
      const parts = db
        .prepare("SELECT data FROM bayside_blobs WHERE key = ? ORDER BY part")
        .all(ref)
        .flatMap((row) => (row.data instanceof Uint8Array ? [row.data] : []));
      if (parts.length === 0) return null;
      const out = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
      let offset = 0;
      for (const part of parts) {
        out.set(part, offset);
        offset += part.length;
      }
      return out;
    });
  };

  // Folder names (`<yyyy-mm-dd>_<id>`) never change, and hashes are kept per file version.
  const folders = new Map<string, string>();
  const fileHashes = new Map<string, string>();

  /** The chat's own folder under `sessions/`, resolved, or null when it has none. */
  const sessionFolder = (id: string): string | null => {
    const known = folders.get(id);
    if (known !== undefined) return known;
    const root = NodePath.join(accountDir(), "sessions");
    try {
      const name = NodeFS.readdirSync(root).find((entry) => entry.endsWith(`_${id}`));
      if (name === undefined) return null;
      const folder = NodeFS.realpathSync(NodePath.join(root, name));
      folders.set(id, folder);
      return folder;
    } catch {
      return null;
    }
  };

  /**
   * A file an answer of the chat names, when it resolves (links followed) inside that chat's own
   * folder; null for anything else, a missing file, or one too large to serve.
   */
  const sessionFile = (id: string, path: string): AsideSessionFile | null => {
    if (!NodePath.isAbsolute(path)) return null;
    const folder = sessionFolder(id);
    if (folder === null) return null;
    try {
      const real = NodeFS.realpathSync(path);
      if (!real.startsWith(`${folder}${NodePath.sep}`)) return null;
      const stat = NodeFS.statSync(real);
      if (!stat.isFile() || stat.size > SESSION_FILE_MAX_BYTES) return null;
      const version = `${real}\0${stat.mtimeMs}\0${stat.size}`;
      let hash = fileHashes.get(version);
      if (hash === undefined) {
        hash = sha256(NodeFS.readFileSync(real));
        fileHashes.set(version, hash);
        if (fileHashes.size > FILE_HASH_CACHE_LIMIT) {
          fileHashes.delete(fileHashes.keys().next().value!);
        }
      }
      return { path: real, name: NodePath.basename(real), hash };
    } catch {
      return null;
    }
  };

  /** A session file's bytes, only while they still hash to what was served. */
  const readSessionFile = (file: AsideSessionFile): Uint8Array | null => {
    try {
      const bytes = NodeFS.readFileSync(file.path);
      return sha256(bytes) === file.hash ? bytes : null;
    } catch {
      return null;
    }
  };

  /** Model ids used by recent chats, newest first, as `provider/modelId`. */
  const recentModels = (limit: number): ReadonlyArray<string> =>
    read(stateDb(), (db) =>
      db
        .prepare(
          `SELECT json_extract(model, '$.provider') || '/' || json_extract(model, '$.modelId') AS model_id
           FROM sessions WHERE json_extract(model, '$.modelId') IS NOT NULL
           GROUP BY model_id ORDER BY max(updated_at) DESC LIMIT ?`,
        )
        .all(limit)
        .flatMap((row) => (typeof row.model_id === "string" ? [row.model_id] : [])),
    );

  /** The account's own defaults from Aside's `settings.json`. */
  const settings = (): {
    readonly defaultModel: unknown;
    readonly defaultPermissionMode: unknown;
  } => {
    try {
      const parsed: unknown = JSON.parse(
        NodeFS.readFileSync(NodePath.join(accountDir(), "settings.json"), "utf8"),
      );
      return {
        defaultModel: Reflect.get(Object(parsed), "defaultModel"),
        defaultPermissionMode: Reflect.get(Object(parsed), "defaultPermissionMode"),
      };
    } catch {
      return { defaultModel: null, defaultPermissionMode: null };
    }
  };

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

  return {
    listSessions,
    getSession,
    listChildren,
    latestTurns,
    revision,
    events,
    media,
    sessionFile,
    readSessionFile,
    recentModels,
    settings,
    available,
  };
}

export type AsideStore = ReturnType<typeof makeAsideStore>;

const sha256 = (bytes: Uint8Array) => NodeCrypto.createHash("sha256").update(bytes).digest("hex");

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
