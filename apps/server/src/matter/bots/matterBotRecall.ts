import { type EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { MATTER_ROOM_THREAD_PREFIX } from "@t3tools/contracts/matterBotRooms";
import type {
  MatterBot,
  MatterBotForgetRequest,
  MatterBotRecallHit,
} from "@t3tools/contracts/matterNativeBots";
import { hostedThreadLink } from "@t3tools/shared/threadLinks";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import { MatterBotError, type MatterBotStore } from "./MatterBotStore.ts";
import { maskMemoryCredentials } from "./memory/credentials.ts";

export const ownedThreads = (sql: SqlClient.SqlClient, main: string | null) =>
  sql`SELECT thread_id FROM orchestration_v2_projection_threads WHERE deleted_at IS NULL AND
    (thread_id=${main} OR CASE WHEN json_valid(payload_json) THEN json_extract(payload_json,'$.lineage.rootThreadId') END=${main})`;

export const createRecallTables = Effect.fn("MatterBotRecall.createTables")(function* (
  sql: SqlClient.SqlClient,
) {
  const fts = yield* sql`SELECT 1 FROM pragma_module_list WHERE name='fts5'`;
  if (!fts.length) return;
  yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_sources (
    id INTEGER PRIMARY KEY, bot TEXT NOT NULL, source TEXT NOT NULL, thread TEXT,
    version TEXT NOT NULL, forgotten INTEGER NOT NULL DEFAULT 0, UNIQUE(bot,source))`;
  yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_passages (
    id INTEGER PRIMARY KEY, source_id INTEGER NOT NULL REFERENCES matter_bot_sources(id) ON DELETE CASCADE,
    part INTEGER NOT NULL, text TEXT NOT NULL, UNIQUE(source_id,part))`;
  yield* sql`CREATE VIRTUAL TABLE IF NOT EXISTS matter_bot_recall USING fts5(text,content='matter_bot_passages',content_rowid='id')`;
  yield* sql`CREATE TRIGGER IF NOT EXISTS matter_bot_recall_insert AFTER INSERT ON matter_bot_passages BEGIN
    INSERT INTO matter_bot_recall(rowid,text) VALUES(new.id,new.text); END`;
  yield* sql`CREATE TRIGGER IF NOT EXISTS matter_bot_recall_delete AFTER DELETE ON matter_bot_passages BEGIN
    INSERT INTO matter_bot_recall(matter_bot_recall,rowid,text) VALUES('delete',old.id,old.text); END`;
});

const discussionThreads = `${MATTER_ROOM_THREAD_PREFIX}*`;

/** The memory editor at a file's line (`part` is 0-based). */
const memoryLineLink = (
  botId: string,
  path: string,
  part: number,
  environmentId?: EnvironmentId,
  shared = false,
) =>
  `/bots/matter/${encodeURIComponent(botId)}?tab=memory${shared ? "&scope=shared" : ""}&file=${encodeURIComponent(path)}&line=${part + 1}${environmentId ? "&environmentId=" + encodeURIComponent(environmentId) : ""}`;
const storage = (cause: unknown) => new MatterBotError({ reason: "storage", cause });

const refreshFiles = Effect.fn("MatterBotRecall.refreshFiles")(function* (
  sql: SqlClient.SqlClient,
  owner: string,
  files: ReadonlyArray<{ readonly path: string; readonly version: string }>,
  readContent: (path: string) => Effect.Effect<string, MatterBotError>,
) {
  const previous = yield* sql<{
    source: string;
    version: string;
  }>`SELECT source,version FROM matter_bot_sources WHERE bot=${owner} AND thread IS NULL`;
  const versions = new Map(previous.map((row) => [row.source, row.version]));
  for (const { path, version } of files) {
    if (path === "IDENTITY.md") continue;
    if (versions.get(path) !== version) {
      // Mask credentials on whole document before splitting lines so FTS never indexes or reveals secrets.
      const masked = maskMemoryCredentials(yield* readContent(path));
      yield* sql`DELETE FROM matter_bot_sources WHERE bot=${owner} AND source=${path}`;
      const [source] = yield* sql<{
        id: number;
      }>`INSERT INTO matter_bot_sources(bot,source,version) VALUES(${owner},${path},${version}) RETURNING id`;
      const lines = masked.split("\n");
      const rows = lines.flatMap((text, part) =>
        text.trim() ? [{ source_id: source!.id, part, text }] : [],
      );
      for (const chunk of Arr.chunksOf(rows, 200))
        yield* sql`INSERT INTO matter_bot_passages ${sql.insert(chunk)}`;
    }
    versions.delete(path);
  }
  for (const path of versions.keys())
    yield* sql`DELETE FROM matter_bot_sources WHERE bot=${owner} AND source=${path}`;
});

const refresh = Effect.fn("MatterBotRecall.refresh")(function* (
  sql: SqlClient.SqlClient,
  store: MatterBotStore["Service"],
  bot: MatterBot,
) {
  yield* refreshFiles(sql, bot.id, yield* store.memoryVersions(bot.id), (path) =>
    store.readMemory(bot.id, path).pipe(Effect.map((result) => result.content)),
  );
  yield* refreshFiles(sql, "", yield* store.sharedMemoryVersions(), (path) =>
    store.readSharedMemory(path).pipe(Effect.map((result) => result.content)),
  );
  // Health covers the entire family. Personal recall excludes even malformed or archived discussions.
  const personal = sql`NOT EXISTS (SELECT 1 FROM orchestration_v2_projection_runs r
    WHERE r.run_id=m.run_id AND json_extract(r.payload_json,'$.channelOrigin') IS NOT NULL)`;
  const family = sql`${ownedThreads(sql, bot.mainThreadId)} AND thread_id NOT GLOB ${discussionThreads}`;
  // A message may be edited, removed or moved outside this family during projection recovery.
  yield* sql`DELETE FROM matter_bot_sources AS s WHERE bot=${bot.id} AND thread IS NOT NULL AND forgotten=0 AND NOT EXISTS (
    SELECT 1 FROM orchestration_v2_projection_messages m WHERE m.message_id=substr(s.source,9)
    AND m.thread_id=s.thread AND m.thread_id IN (${family})
    AND m.streaming=0 AND m.role IN ('user','assistant') AND m.updated_at=s.version AND ${personal})`;
  yield* sql`INSERT INTO matter_bot_sources(bot,source,version,thread)
    SELECT ${bot.id},'message/' || m.message_id,m.updated_at,m.thread_id
    FROM orchestration_v2_projection_messages m
    WHERE m.thread_id IN (${family}) AND ${personal} AND m.streaming=0 AND m.role IN ('user','assistant')
    AND NOT EXISTS (SELECT 1 FROM matter_bot_sources s WHERE s.bot=${bot.id} AND s.source='message/' || m.message_id)
    AND json_valid(m.payload_json) AND json_extract(m.payload_json,'$.hidden') IS NOT 1 AND length(json_extract(m.payload_json,'$.text'))>0`;
  yield* sql`INSERT INTO matter_bot_passages(source_id,part,text)
    SELECT s.id,0,json_extract(m.payload_json,'$.text') FROM matter_bot_sources s
    JOIN orchestration_v2_projection_messages m ON m.message_id=substr(s.source,9) AND m.thread_id=s.thread
    WHERE s.bot=${bot.id} AND s.thread IS NOT NULL AND s.forgotten=0
    AND NOT EXISTS (SELECT 1 FROM matter_bot_passages p WHERE p.source_id=s.id AND p.part=0)`;
});

const common = new Set(
  "a about an and are as at be by can did do does for from how i in is it latest me my of on or our that the this to was we were what when where which who why with you".split(
    " ",
  ),
);
export const searchRecall = Effect.fn("MatterBotRecall.search")(function* (
  sql: SqlClient.SqlClient,
  store: MatterBotStore["Service"],
  bot: MatterBot,
  query: string,
  environmentId?: EnvironmentId,
  excludeMessage?: string,
) {
  const tokens =
    query
      .slice(0, 2000)
      .toLowerCase()
      .replace(/['’]s\b/g, "")
      .match(/[\p{L}\p{N}]+/gu) ?? [];
  // FTS5 splits hyphenated names. Scoring adjacent pairs as phrases favors
  // the intact name while keeping partial matches.
  const wordLimit = 16;
  const words = new Set<string>();
  const pairs = new Set<string>();
  for (const [i, word] of tokens.entries()) {
    if (common.has(word)) continue;
    words.add(word);
    const previous = tokens[i - 1];
    if (previous && words.has(previous) && pairs.size < wordLimit - 1)
      pairs.add(`${previous} ${word}`);
    if (words.size === wordLimit) break;
  }
  if (!words.size) return [];
  const match = [...words, ...pairs].map((w) => `"${w}"`).join(" OR ");
  return yield* sql
    .withTransaction(
      Effect.gen(function* () {
        yield* refresh(sql, store, bot);
        const rows = yield* sql<{
          bot: string;
          source: string;
          part: number;
          version: string;
          thread: string | null;
          snippet: string;
        }>`
      SELECT s.bot,s.source,p.part,s.version,s.thread,substr(snippet(matter_bot_recall,0,'','','…',24),1,480) AS snippet
      FROM matter_bot_recall JOIN matter_bot_passages p ON p.id=matter_bot_recall.rowid
      JOIN matter_bot_sources s ON s.id=p.source_id
      WHERE matter_bot_recall MATCH ${match} AND (s.bot=${bot.id} OR (s.bot='' AND s.thread IS NULL)) AND s.forgotten=0 AND s.source!=${"message/" + (excludeMessage ?? "")}
      AND (s.thread IS NULL OR s.thread NOT GLOB ${discussionThreads})
      -- Only chat versions are timestamps. Journals carry the date in their path and append new lines.
      ORDER BY rank,
        CASE WHEN s.thread IS NOT NULL THEN s.version
             WHEN s.source GLOB 'journal/*' THEN substr(s.source,9,10) END DESC NULLS FIRST,
        CASE WHEN s.bot='' THEN 1 ELSE 0 END,
        s.source, CASE WHEN s.source GLOB 'journal/*' THEN -p.part ELSE p.part END
      LIMIT 8`;
        return rows.map(({ bot: owner, thread, snippet, ...row }): MatterBotRecallHit => {
          const shared = thread === null && owner === "";
          return {
            ...row,
            scope: thread ? "chat" : shared ? "shared" : "personal",
            snippet: maskMemoryCredentials(snippet),
            link: thread
              ? environmentId
                ? hostedThreadLink({ environmentId, threadId: ThreadId.make(thread) })
                : thread
              : memoryLineLink(bot.id, row.source, row.part, environmentId, shared),
          };
        });
      }),
    )
    .pipe(Effect.mapError(storage));
});

export const forgetRecall = Effect.fn("MatterBotRecall.forget")(function* (
  sql: SqlClient.SqlClient,
  store: MatterBotStore["Service"],
  bot: MatterBot,
  hit: MatterBotForgetRequest,
) {
  const shared = hit.scope === "shared";
  const owner = shared ? "" : bot.id;
  return yield* sql
    .withTransaction(
      Effect.gen(function* () {
        yield* refresh(sql, store, bot);
        const [row] = yield* sql<{
          id: number;
          thread: string | null;
          text: string;
        }>`SELECT s.id,s.thread,p.text FROM matter_bot_sources s
      JOIN matter_bot_passages p ON p.source_id=s.id WHERE s.bot=${owner} AND s.source=${hit.source} AND s.version=${hit.version} AND p.part=${hit.part}`;
        if (!row) return yield* new MatterBotError({ reason: "conflict" });
        if (row.thread !== null) {
          yield* sql`UPDATE matter_bot_sources SET forgotten=1 WHERE id=${row.id}`;
          yield* sql`DELETE FROM matter_bot_passages WHERE source_id=${row.id}`;
        } else {
          const { file, content } = shared
            ? yield* store.readSharedMemory(hit.source)
            : yield* store.readMemory(bot.id, hit.source);
          const lines = content.split("\n");
          const maskedLines = maskMemoryCredentials(content).split("\n");
          if (lines[hit.part] !== row.text && maskedLines[hit.part] !== row.text)
            return yield* new MatterBotError({ reason: "conflict" });
          lines.splice(hit.part, 1);
          const next = lines.join("\n");
          if (shared) {
            yield* store.writeSharedMemory({
              path: hit.source,
              expectedSha256: file.sha256,
              content: next,
            });
          } else {
            yield* store.writeMemory(bot.id, {
              path: hit.source,
              expectedSha256: file.sha256,
              content: next,
            });
          }
          yield* sql`DELETE FROM matter_bot_sources WHERE id=${row.id}`;
        }
      }),
    )
    .pipe(Effect.mapError((e) => (e._tag === "MatterBotError" ? e : storage(e))));
});

/**
 * Forgets one line a card shows. A file line is found again by its text, nearest where it was,
 * since the file may have changed since; `gone` when it is no longer there (or no longer the
 * version a chat passage had).
 */
export const forgetLine = Effect.fn("MatterBotRecall.forgetLine")(function* (
  sql: SqlClient.SqlClient,
  store: MatterBotStore["Service"],
  bot: MatterBot,
  item: {
    readonly path: string;
    readonly part: number;
    readonly version?: string;
    readonly line: string;
  },
) {
  const exact =
    item.version === undefined
      ? Effect.succeed("gone" as const)
      : forgetRecall(sql, store, bot, {
          source: item.path,
          version: item.version,
          part: item.part,
        }).pipe(
          Effect.as("forgotten" as const),
          Effect.catchIf(
            (e) => e.reason === "conflict",
            () => Effect.succeed("gone" as const),
          ),
        );
  if (item.path.startsWith("message/")) return yield* exact;
  if ((yield* exact) === "forgotten") return "forgotten" as const;
  const maskedLine = maskMemoryCredentials(item.line);
  const [row] = yield* sql
    .withTransaction(
      Effect.gen(function* () {
        yield* refresh(sql, store, bot);
        return yield* sql<{ version: string; part: number }>`SELECT s.version,p.part
          FROM matter_bot_sources s JOIN matter_bot_passages p ON p.source_id=s.id
          WHERE s.bot=${bot.id} AND s.source=${item.path} AND s.thread IS NULL AND (p.text=${item.line} OR p.text=${maskedLine})
          ORDER BY abs(p.part-${item.part}) LIMIT 1`;
      }),
    )
    .pipe(Effect.mapError((e) => (e._tag === "MatterBotError" ? e : storage(e))));
  if (!row) return "gone" as const;
  yield* forgetRecall(sql, store, bot, { source: item.path, version: row.version, part: row.part });
  return "forgotten" as const;
});

/**
 * Takes a forget back: a chat passage is indexed again, and a file line goes back where it was
 * (nearest place the file still has) unless the file already has it again.
 */
export const restoreLine = Effect.fn("MatterBotRecall.restoreLine")(function* (
  sql: SqlClient.SqlClient,
  store: MatterBotStore["Service"],
  bot: MatterBot,
  item: { readonly path: string; readonly part: number; readonly line: string },
) {
  if (item.path.startsWith("message/")) {
    yield* sql`DELETE FROM matter_bot_sources WHERE bot=${bot.id} AND source=${item.path} AND forgotten=1`.pipe(
      Effect.mapError(storage),
    );
    return;
  }
  const current = yield* store.readMemory(bot.id, item.path).pipe(
    Effect.map(({ file, content }) => ({ sha: file.sha256 as string | null, content })),
    Effect.catchIf(
      (e) => e.reason === "not_found",
      () => Effect.succeed({ sha: null, content: "" }),
    ),
  );
  const lines = current.content ? current.content.split("\n") : [];
  if (lines.includes(item.line)) return;
  // Before a trailing newline's empty last line, never after it.
  const end = lines.at(-1) === "" ? lines.length - 1 : lines.length;
  lines.splice(Math.min(item.part, end), 0, item.line);
  yield* store.writeMemory(bot.id, {
    path: item.path,
    expectedSha256: current.sha,
    content: lines.join("\n") + (current.content ? "" : "\n"),
  });
});
