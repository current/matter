import {
  MATTER_BOT_MAX_ARTIFACTS,
  MATTER_BOT_MAX_ARTIFACT_VERSIONS,
  type MatterBotArtifact,
  type MatterBotArtifactCreateRequest,
  type MatterBotArtifactDetail,
  type MatterBotArtifactTurn,
  type MatterBotArtifactUpdateRequest,
} from "@t3tools/contracts";
import { randomUuidV4 } from "@t3tools/provider-core/server/randomUuid";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as Database from "../MatterBotDatabase.ts";
import { MatterBotError } from "../MatterBotStore.ts";

const maxContentBytes = 256 * 1024;
const maxHistoryBytes = 64 * 1024 * 1024;
const storage = (cause: unknown) => new MatterBotError({ reason: "storage", cause });

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_artifacts (
        id TEXT PRIMARY KEY NOT NULL, bot_id TEXT NOT NULL, kind TEXT NOT NULL,
        version INTEGER NOT NULL, created_at TEXT NOT NULL, history_bytes INTEGER NOT NULL
      )`;
      yield* sql`CREATE INDEX IF NOT EXISTS matter_bot_artifacts_by_bot ON matter_bot_artifacts(bot_id)`;
      yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_artifact_versions (
        artifact_id TEXT NOT NULL REFERENCES matter_bot_artifacts(id) ON DELETE CASCADE,
        version INTEGER NOT NULL, title TEXT NOT NULL, content TEXT NOT NULL, updated_at TEXT NOT NULL,
        PRIMARY KEY(artifact_id,version)
      )`;
      yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_artifact_turns (
        artifact_id TEXT NOT NULL REFERENCES matter_bot_artifacts(id) ON DELETE CASCADE,
        run_id TEXT NOT NULL, version INTEGER NOT NULL,
        PRIMARY KEY(artifact_id,run_id)
      )`;
    }),
  );

  const fields = sql`a.id, a.bot_id AS botId, a.kind, a.created_at AS createdAt,
    v.version, v.title, v.updated_at AS updatedAt`;
  const list = Effect.fn("MatterBotArtifacts.list")(function* (botId: string) {
    return yield* sql<MatterBotArtifact>`SELECT ${fields} FROM matter_bot_artifacts a
      JOIN matter_bot_artifact_versions v ON v.artifact_id=a.id AND v.version=a.version
      WHERE a.bot_id=${botId} ORDER BY v.updated_at DESC, a.id`.pipe(Effect.mapError(storage));
  });
  const listWithTurns = Effect.fn("MatterBotArtifacts.listWithTurns")(function* (botId: string) {
    const items = yield* list(botId);
    if (!items.length) return items;
    // Bound the transcript metadata independently of the library and revision sizes.
    const rows = yield* sql<MatterBotArtifactTurn & { id: string }>`
      SELECT a.id, t.run_id AS runId, t.version, v.title,
        CASE WHEN a.kind = 'doc' THEN substr(v.content,1,180) ELSE '' END AS excerpt
      FROM matter_bot_artifacts a
      JOIN matter_bot_artifact_turns t ON t.artifact_id=a.id
      JOIN matter_bot_artifact_versions v ON v.artifact_id=a.id AND v.version=t.version
      WHERE a.bot_id=${botId} ORDER BY t.rowid DESC LIMIT 256`.pipe(Effect.mapError(storage));
    const byId = new Map<string, MatterBotArtifactTurn[]>();
    for (const { id, ...turn } of rows) {
      const entries = byId.get(id) ?? [];
      entries.push(turn);
      byId.set(id, entries);
    }
    return items.map((item) => (byId.has(item.id) ? { ...item, turns: byId.get(item.id)! } : item));
  });
  const read = Effect.fn("MatterBotArtifacts.read")(function* (
    botId: string,
    id: string,
    version?: number,
  ) {
    const [artifact] = yield* sql<MatterBotArtifactDetail>`SELECT ${fields}, v.content
      FROM matter_bot_artifacts a JOIN matter_bot_artifact_versions v
      ON v.artifact_id=a.id AND v.version=COALESCE(${version ?? null},a.version)
      WHERE a.bot_id=${botId} AND a.id=${id}`.pipe(Effect.mapError(storage));
    if (!artifact) return yield* new MatterBotError({ reason: "not_found" });
    return artifact;
  });

  const changedOrMissing = Effect.fn("MatterBotArtifacts.changedOrMissing")(function* (
    botId: string,
    id: string,
  ) {
    const [exists] =
      yield* sql`SELECT 1 FROM matter_bot_artifacts WHERE bot_id=${botId} AND id=${id}`;
    return yield* new MatterBotError({ reason: exists ? "conflict" : "not_found" });
  });
  const write = Effect.fn("MatterBotArtifacts.write")(
    function* (
      botId: string,
      input:
        | MatterBotArtifactCreateRequest
        | (MatterBotArtifactUpdateRequest & { readonly artifactId: string }),
      runId?: string | null,
    ) {
      const { title, content } = input;
      const contentBytes = Buffer.byteLength(content);
      // Reject text the SQLite driver would truncate or replace during UTF-8 conversion.
      if (
        contentBytes > maxContentBytes ||
        [title, content].some((s) => !s.isWellFormed() || s.includes("\0"))
      ) {
        return yield* new MatterBotError({ reason: "invalid_request" });
      }
      const bytes = contentBytes + Buffer.byteLength(title);
      const updatedAt = DateTime.formatIso(yield* DateTime.now);
      const creating = "kind" in input;
      const id = creating ? yield* randomUuidV4 : input.artifactId;
      const returning = sql`RETURNING kind, created_at AS createdAt, version`;
      type Head = Pick<MatterBotArtifact, "kind" | "createdAt" | "version">;
      const [head] = yield* creating
        ? sql<Head>`INSERT INTO matter_bot_artifacts(id,bot_id,kind,version,created_at,history_bytes)
            VALUES(${id},${botId},${input.kind},1,${updatedAt},${bytes}) ${returning}`
        : sql<Head>`UPDATE matter_bot_artifacts SET version=version+1, history_bytes=history_bytes+${bytes}
            WHERE bot_id=${botId} AND id=${id} AND version=${input.expectedVersion} ${returning}`;
      if (!head) return yield* changedOrMissing(botId, id);
      // Roll back the head change on a quota failure. Never evict an earlier revision.
      const [usage] = yield* sql<{ count: number; bytes: number }>`
        SELECT COUNT(*) AS count, SUM(history_bytes) AS bytes FROM matter_bot_artifacts WHERE bot_id=${botId}`;
      if (
        head.version > MATTER_BOT_MAX_ARTIFACT_VERSIONS ||
        usage!.count > MATTER_BOT_MAX_ARTIFACTS ||
        usage!.bytes > maxHistoryBytes
      ) {
        return yield* new MatterBotError({ reason: "limit" });
      }
      yield* sql`INSERT INTO matter_bot_artifact_versions(artifact_id,version,title,content,updated_at)
        VALUES(${id},${head.version},${title},${content},${updatedAt})`;
      if (runId) {
        yield* sql`INSERT INTO matter_bot_artifact_turns(artifact_id,run_id,version)
          VALUES(${id},${runId},${head.version})
          ON CONFLICT(artifact_id,run_id) DO UPDATE SET version=excluded.version`;
      }
      return { id, botId, ...head, title, updatedAt };
    },
    sql.withTransaction,
    Effect.catchTags({ SqlError: (cause) => Effect.fail(storage(cause)) }),
  );

  const remove = Effect.fn("MatterBotArtifacts.remove")(
    function* (botId: string, id: string, expectedVersion: number) {
      const [deleted] = yield* sql`DELETE FROM matter_bot_artifacts
        WHERE bot_id=${botId} AND id=${id} AND version=${expectedVersion} RETURNING id`;
      if (!deleted) return yield* changedOrMissing(botId, id);
    },
    sql.withTransaction,
    Effect.catchTags({ SqlError: (cause) => Effect.fail(storage(cause)) }),
  );

  return { list, listWithTurns, read, write, remove };
});

export class MatterBotArtifacts extends Context.Service<
  MatterBotArtifacts,
  Effect.Success<typeof make>
>()("t3/matter/bots/artifacts/MatterBotArtifacts") {}

export const layer = Layer.effect(MatterBotArtifacts, make).pipe(Layer.provide(Database.layer));
