import {
  MATTER_BOT_SQLITE_SEED_PATHS,
  type MatterBotMemoryScope,
  type MatterBotRememberRequest,
  type MatterBotRememberResult,
} from "@t3tools/contracts/matterNativeBots";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import { isBotError, MatterBotError } from "../MatterBotStore.ts";
import {
  errorMemoryLines,
  looksLikeCredential,
  maskMemoryCredentials,
  REDACTED_MARKER,
} from "./credentials.ts";
import { escapePromptData } from "./memoryBudget.ts";
import { appendMemoryFact, droppedQuotes, editMemory } from "./memoryEdit.ts";
import { latestEndedDate, splitEndedEntries, stampMemoryEntry } from "./memoryExpiry.ts";
import type { MemoryPromptDocument } from "./memoryPrompt.ts";

export const createMemoryTables = Effect.fn("MatterBotMemory.createTables")(function* (
  sql: SqlClient.SqlClient,
) {
  yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_memory_docs(id INTEGER PRIMARY KEY,scope TEXT NOT NULL,bot_id TEXT NOT NULL,path TEXT NOT NULL,content TEXT NOT NULL,revision INTEGER NOT NULL,updated_at TEXT NOT NULL,UNIQUE(scope,bot_id,path))`;
  yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_memory_revisions(doc_id INTEGER NOT NULL REFERENCES matter_bot_memory_docs(id) ON DELETE CASCADE, revision INTEGER NOT NULL,content TEXT NOT NULL,source_run_id TEXT,source_thread_id TEXT,created_at TEXT NOT NULL,PRIMARY KEY(doc_id,revision))`;
});
/** Whole copies of a document, kept to recover from. Nothing in Matter shows them. */
const KEPT_REVISIONS = 50;
type Source = { threadId: string; runId?: string | undefined };
export const storage = (cause: unknown) =>
  isBotError(cause) ? cause : new MatterBotError({ reason: "storage", cause });

export function makeMemoryStore(sql: SqlClient.SqlClient) {
  const document = (botId: string, path: string) =>
    sql<
      MemoryPromptDocument & { updatedAt: string }
    >`SELECT scope,path,revision,content,updated_at AS updatedAt FROM matter_bot_memory_docs WHERE bot_id=${botId} AND path=${path}`.pipe(
      Effect.map((rows) => rows[0]),
      Effect.mapError(storage),
    );
  const versions = (id: string) =>
    sql<{
      path: string;
      revision: number;
    }>`SELECT path, revision FROM matter_bot_memory_docs WHERE bot_id=${id} ORDER BY path`.pipe(
      Effect.mapError(storage),
    );
  const docs = (botId: string) =>
    sql<
      MemoryPromptDocument & { updatedAt: string }
    >`SELECT scope,path,revision,content,updated_at AS updatedAt FROM matter_bot_memory_docs WHERE bot_id=${botId} ORDER BY path`;
  const commit = Effect.fn("MatterBotMemory.commit")(function* (
    botId: string,
    path: string,
    content: string,
    revision: number,
    source?: Source,
  ) {
    const scope: MatterBotMemoryScope = botId ? "bot" : "shared";
    const now = DateTime.formatIso(yield* DateTime.now);
    const [saved] =
      revision === 0
        ? yield* sql<{
            id: number;
          }>`INSERT OR IGNORE INTO matter_bot_memory_docs(scope,bot_id,path,content,revision,updated_at) VALUES(${scope},${botId},${path},${content},1,${now}) RETURNING id`
        : yield* sql<{
            id: number;
          }>`UPDATE matter_bot_memory_docs SET content=${content},revision=revision+1,updated_at=${now} WHERE bot_id=${botId} AND path=${path} AND revision=${revision} RETURNING id`;
    if (!saved) return false;
    yield* sql`INSERT INTO matter_bot_memory_revisions VALUES(${saved.id},${revision + 1},${content},${source?.runId ?? null},${source?.threadId ?? null},${now})`;
    yield* sql`DELETE FROM matter_bot_memory_revisions WHERE doc_id=${saved.id} AND revision<=${revision + 1 - KEPT_REVISIONS}`;
    return true;
  });
  const remove = Effect.fn("MatterBotMemory.remove")(function* (
    botId: string,
    path: string,
    expectedRevision?: number,
  ) {
    const [deleted] =
      expectedRevision === undefined
        ? yield* sql<{
            id: number;
          }>`DELETE FROM matter_bot_memory_docs WHERE bot_id=${botId} AND path=${path} RETURNING id`
        : yield* sql<{
            id: number;
          }>`DELETE FROM matter_bot_memory_docs WHERE bot_id=${botId} AND path=${path} AND revision=${expectedRevision} RETURNING id`;
    return Boolean(deleted);
  });
  const seedShared = () =>
    sql.withTransaction(
      Effect.gen(function* () {
        for (const path of MATTER_BOT_SQLITE_SEED_PATHS) yield* commit("", path, "", 0);
      }),
    );
  const seed = (id: string, files: readonly { path: string; content: string }[]) =>
    sql.withTransaction(
      Effect.gen(function* () {
        for (const file of files) yield* commit(id, file.path, file.content, 0);
        for (const owner of [id, ""])
          for (const path of MATTER_BOT_SQLITE_SEED_PATHS) yield* commit(owner, path, "", 0);
      }),
    );
  const remember = Effect.fn("MatterBotMemory.remember")(function* (
    id: string,
    input: MatterBotRememberRequest,
    source: Source,
  ): Effect.fn.Return<MatterBotRememberResult, MatterBotError> {
    const owner = input.shared ? "" : id;
    const path = input.path?.trim() || "MEMORY.md";
    const today = DateTime.formatIso(yield* DateTime.now).slice(0, 10);
    const operations = [];
    for (const op of input.operations) {
      if (op.action === "remove") {
        operations.push(op);
        continue;
      }
      if (looksLikeCredential(op.content) || looksLikeCredential(op.until ?? ""))
        return { error: "Memory cannot store hidden values.", entries: [] };
      operations.push({ ...op, content: stampMemoryEntry(op.content, today, op.until) });
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      const doc = yield* document(owner, path);
      if (!doc || path === "ARCHIVE.md")
        return { error: "Choose an existing active memory document.", entries: [] };
      const edit = editMemory(doc.content, operations, undefined, errorMemoryLines(doc.content));
      if ("error" in edit) return edit;
      const dropped = droppedQuotes(
        maskMemoryCredentials(doc.content),
        maskMemoryCredentials(edit.content),
      )
        .filter((quote) => !quote.includes(REDACTED_MARKER))
        .map(escapePromptData);
      if (
        edit.content === doc.content ||
        (yield* sql
          .withTransaction(commit(owner, path, edit.content, doc.revision, source))
          .pipe(Effect.mapError(storage)))
      )
        return {
          ok: true,
          ...(edit.alreadySaved ? { alreadySaved: edit.alreadySaved } : {}),
          ...(dropped.length
            ? {
                dropped,
                droppedNote:
                  "Check whether this exact wording still matters. Restore it if it does.",
              }
            : {}),
        };
    }
    return yield* new MatterBotError({ reason: "conflict" });
  });
  const loadAndArchiveBotMemory = (id: string, now: Date) =>
    sql
      .withTransaction(
        Effect.gen(function* () {
          const active: MemoryPromptDocument[] = [];
          const today = latestEndedDate(now);
          for (const owner of [id, ""]) {
            const all = yield* docs(owner);
            const archive = all.find((d) => d.path === "ARCHIVE.md");
            const moves: Array<{
              doc: (typeof all)[number];
              current: string;
              ended: string[];
            }> = [];
            for (const doc of all) {
              if (doc.path === "ARCHIVE.md" || !doc.content) continue;
              const { current, ended } = splitEndedEntries(doc.content, today);
              if (ended.length) moves.push({ doc, current, ended });
              if (current.trim())
                active.push({
                  ...doc,
                  content: current,
                  revision: doc.revision + (ended.length ? 1 : 0),
                });
            }
            if (moves.length) {
              // Deduplicate archived entries and retain permanent archive storage without truncating.
              const nextArchive = moves
                .flatMap((move) => move.ended)
                .reduce(appendMemoryFact, archive?.content ?? "");
              if (!archive || nextArchive !== archive.content) {
                if (!(yield* commit(owner, "ARCHIVE.md", nextArchive, archive?.revision ?? 0)))
                  return yield* new MatterBotError({ reason: "conflict" });
              }
              for (const { doc, current } of moves) {
                if (!(yield* commit(owner, doc.path, current, doc.revision)))
                  return yield* new MatterBotError({ reason: "conflict" });
              }
            }
          }
          return active;
        }),
      )
      .pipe(Effect.mapError(storage));
  return {
    docs,
    document,
    versions,
    commit,
    remove,
    seed,
    seedShared,
    remember,
    loadAndArchiveBotMemory,
  };
}
