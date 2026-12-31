import * as Publisher from "./ArtifactSharePublisher.ts";
import { exceedsMatterArtifactLimit } from "@t3tools/contracts/matterBotArtifacts";
import type {
  MatterChatArtifact,
  MatterChatArtifactCreateRequest,
  MatterChatArtifactUpdateRequest,
  MatterChatArtifactDetail,
  MatterChatArtifactTurn,
  MatterChatArtifactVersion,
} from "@t3tools/contracts/matterChatArtifacts";
import { randomUuidV4 } from "@t3tools/provider-core/server/randomUuid";
import { parseAndValidateMatterUiSpec } from "@t3tools/shared/matterJsonRenderCatalog";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as SqlClient from "effect/sql/SqlClient";
import { MatterBotError } from "../bots/MatterBotStore.ts";
import { artifactCardText } from "./artifactCardText.ts";

const SQLITE_CONSTRAINT_UNIQUE = 2067;

export const failure = (reason: "not_found" | "conflict" | "limit" | "invalid_request") =>
  new MatterBotError({ reason });
export const storage = (cause: unknown) => new MatterBotError({ reason: "storage", cause });
export function isUniqueConstraint(cause: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = cause;
  while (Predicate.isObject(current) && !seen.has(current)) {
    seen.add(current);
    if (
      current.errcode === SQLITE_CONSTRAINT_UNIQUE ||
      (typeof current.message === "string" && current.message.includes("UNIQUE constraint failed"))
    ) {
      return true;
    }
    current = current.cause;
  }
  return false;
}
const now = Effect.map(DateTime.now, DateTime.formatIso);

export const tables = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE IF NOT EXISTS matter_chat_artifacts (
 id TEXT PRIMARY KEY NOT NULL, thread_id TEXT NOT NULL, kind TEXT NOT NULL, version INTEGER NOT NULL,
 created_at TEXT NOT NULL, trashed_at TEXT, history_bytes INTEGER NOT NULL)`;
    yield* sql`CREATE INDEX IF NOT EXISTS matter_chat_artifacts_thread ON matter_chat_artifacts(thread_id,trashed_at)`;
    yield* sql`CREATE TABLE IF NOT EXISTS matter_chat_artifact_versions(
 artifact_id TEXT NOT NULL REFERENCES matter_chat_artifacts(id) ON DELETE CASCADE,
 version INTEGER NOT NULL,title TEXT NOT NULL,content TEXT NOT NULL, updated_at TEXT NOT NULL,
 PRIMARY KEY(artifact_id,version))`;
    // The turn whose agent saved a version. The chat's card comes from here, so it never depends on
    // how a provider reports the tool call.
    yield* sql`CREATE TABLE IF NOT EXISTS matter_chat_artifact_turns(
 artifact_id TEXT NOT NULL REFERENCES matter_chat_artifacts(id) ON DELETE CASCADE,
 run_id TEXT NOT NULL,version INTEGER NOT NULL,excerpt TEXT NOT NULL,
 PRIMARY KEY(artifact_id,run_id))`;
    yield* sql`CREATE TABLE IF NOT EXISTS matter_chat_artifact_shares(
 artifact_id TEXT PRIMARY KEY NOT NULL, version INTEGER NOT NULL, token TEXT UNIQUE NOT NULL,
 slug TEXT UNIQUE,expires_at TEXT,follow_latest INTEGER NOT NULL,
 FOREIGN KEY(artifact_id,version) REFERENCES matter_chat_artifact_versions(artifact_id,version) ON DELETE CASCADE)`;
  }),
);

/**
 * `token` holds a hash: a random link's address is shown once, when it is made. Its key on a share
 * domain stays readable in `publish_key`, or the copy there could not be updated or taken down.
 */
const hashStoredTokens = Effect.fn("MatterChatArtifacts.hashStoredTokens")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const digest = yield* Digest.Digest;
  const publisher = yield* Publisher.optional;
  const columns = yield* sql<{ name: string }>`PRAGMA table_info(matter_chat_artifact_shares)`;
  if (!columns.some((column) => column.name === "publish_key"))
    yield* sql`ALTER TABLE matter_chat_artifact_shares ADD COLUMN publish_key TEXT`;
  // Links made before hashing, or by an older Matter since: a hash is longer than a token.
  const plain = yield* sql<{
    id: string;
    token: string;
  }>`SELECT artifact_id AS id,token FROM matter_chat_artifact_shares WHERE length(token)<64`;
  if (plain.length === 0) return;
  const published = yield* publisher.configured.pipe(Effect.orElseSucceed(() => true));
  for (const { id, token } of plain) {
    const hash = yield* digest.digestHex(Digest.sha256, Buffer.from(token));
    const key = published ? Publisher.chatKey({ slug: null, token }) : null;
    yield* sql`UPDATE matter_chat_artifact_shares
      SET token=${hash},publish_key=CASE WHEN slug IS NULL THEN ${key} END WHERE artifact_id=${id}`;
  }
});

/** What names a link on the share domain; null when it was never copied there. */
export const publishedKey = (sql: SqlClient.SqlClient) =>
  sql`CASE WHEN s.slug IS NULL THEN s.publish_key ELSE 'slug/' || s.slug END`;

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const publisher = yield* Publisher.optional;
  yield* hashStoredTokens();
  const activeShare = Effect.fn("MatterChatArtifacts.activeShare")(function* (id: string) {
    const [row] = yield* sql<{
      slug: string | null;
      key: string | null;
      version: number;
      expiresAt: string | null;
    }>`
      SELECT s.slug,${publishedKey(sql)} AS key,s.version,s.expires_at AS expiresAt
      FROM matter_chat_artifact_shares s
      WHERE s.artifact_id=${id} AND (s.expires_at IS NULL OR s.expires_at>${yield* now})`.pipe(
      Effect.mapError(storage),
    );
    return row;
  });
  const unpublish = Effect.fn("MatterChatArtifacts.unpublish")(function* (id: string) {
    const share = yield* activeShare(id);
    if (share?.key) yield* publisher.unpublish([share.key]);
  });
  const fields = sql`a.id,a.thread_id AS threadId,a.kind,a.created_at AS createdAt,a.trashed_at AS trashedAt,v.title,v.version,v.updated_at AS updatedAt`;
  const read = Effect.fn("MatterChatArtifacts.read")(function* (
    threadId: string,
    id: string,
    version?: number,
  ) {
    const [row] =
      yield* sql<MatterChatArtifactDetail>`SELECT ${fields},v.content FROM matter_chat_artifacts a JOIN matter_chat_artifact_versions v
 ON v.artifact_id=a.id AND v.version=COALESCE(${version ?? null},a.version)
 WHERE a.id=${id} AND a.thread_id=${threadId} AND a.trashed_at IS NULL`.pipe(
        Effect.mapError(storage),
      );
    if (!row) return yield* failure("not_found");
    return row;
  });
  const list = Effect.fn("MatterChatArtifacts.list")(function* (threadId?: string, trash = false) {
    return yield* sql<MatterChatArtifact>`SELECT ${fields} FROM matter_chat_artifacts a JOIN matter_chat_artifact_versions v ON v.artifact_id=a.id AND v.version=a.version
 WHERE ${threadId === undefined ? sql`1` : sql`a.thread_id=${threadId}`} AND (a.trashed_at IS NOT NULL)=${Number(trash)}
 ORDER BY v.updated_at DESC,a.id LIMIT ${threadId === undefined ? 100 : -1}`.pipe(
      Effect.mapError(storage),
    );
  });
  const listWithTurns = Effect.fn("MatterChatArtifacts.listWithTurns")(function* (
    threadId: string,
  ) {
    const items = yield* list(threadId);
    if (!items.length) return items;
    const rows = yield* sql<
      MatterChatArtifactTurn & { id: string }
    >`SELECT a.id,t.run_id AS runId,t.version,v.title,t.excerpt
 FROM matter_chat_artifacts a JOIN matter_chat_artifact_turns t ON t.artifact_id=a.id
 JOIN matter_chat_artifact_versions v ON v.artifact_id=a.id AND v.version=t.version
 WHERE a.thread_id=${threadId} AND a.trashed_at IS NULL ORDER BY t.rowid DESC LIMIT 256`.pipe(
      Effect.mapError(storage),
    );
    const byId = Map.groupBy(rows, (row) => row.id);
    return items.map((item) => {
      const turns = byId.get(item.id)?.map(({ id: _, ...turn }) => turn);
      return turns ? { ...item, turns } : item;
    });
  });
  const listVersions = Effect.fn("MatterChatArtifacts.listVersions")(function* (
    threadId: string,
    id: string,
  ) {
    const rows =
      yield* sql<MatterChatArtifactVersion>`SELECT v.title,v.version,v.updated_at AS updatedAt FROM matter_chat_artifacts a JOIN matter_chat_artifact_versions v ON v.artifact_id=a.id WHERE a.thread_id=${threadId} AND a.id=${id} AND a.trashed_at IS NULL ORDER BY v.version DESC`.pipe(
        Effect.mapError(storage),
      );
    if (!rows.length) return yield* failure("not_found");
    return rows;
  });
  const write = Effect.fnUntraced(
    function* (
      threadId: string,
      id: string,
      input: MatterChatArtifactCreateRequest | MatterChatArtifactUpdateRequest,
      runId?: string | null,
    ) {
      if (exceedsMatterArtifactLimit(input.content)) return yield* failure("limit");
      const bytes = Buffer.byteLength(input.content);
      const timestamp = yield* now;
      const version = "expectedVersion" in input ? input.expectedVersion + 1 : 1;
      if ("kind" in input) {
        if (input.kind === "ui") {
          const validated = parseAndValidateMatterUiSpec(input.content);
          if (!validated.ok)
            return yield* new MatterBotError({
              reason: "invalid_request",
              cause: validated.error,
            });
        }
        const [count] = yield* sql<{
          n: number;
        }>`SELECT COUNT(*) AS n FROM matter_chat_artifacts WHERE thread_id=${threadId}`;
        if (count && count.n >= 128) return yield* failure("limit");
        yield* sql`INSERT INTO matter_chat_artifacts(id,thread_id,kind,version,created_at,history_bytes) VALUES(${id},${threadId},${input.kind},1,${timestamp},${bytes})`;
      } else {
        const [head] = yield* sql<{
          kind: string;
          version: number;
          history_bytes: number;
        }>`SELECT kind,version,history_bytes FROM matter_chat_artifacts WHERE id=${id} AND thread_id=${threadId} AND trashed_at IS NULL`;
        if (!head) return yield* failure("not_found");
        if (head.kind === "ui") {
          const validated = parseAndValidateMatterUiSpec(input.content);
          if (!validated.ok)
            return yield* new MatterBotError({
              reason: "invalid_request",
              cause: validated.error,
            });
        }
        if (head.version !== input.expectedVersion) return yield* failure("conflict");
        if (version > 1024 || head.history_bytes + bytes > 64 * 1024 * 1024)
          return yield* failure("limit");
        const [updated] =
          yield* sql`UPDATE matter_chat_artifacts SET version=${version},history_bytes=history_bytes+${bytes} WHERE id=${id} AND thread_id=${threadId} AND version=${input.expectedVersion} AND trashed_at IS NULL RETURNING version`;
        if (!updated) return yield* failure("conflict");
      }
      yield* sql`INSERT INTO matter_chat_artifact_versions(artifact_id,version,title,content,updated_at) VALUES(${id},${version},${input.title},${input.content},${timestamp})`;
      const saved = yield* read(threadId, id);
      if (runId) {
        yield* sql`INSERT INTO matter_chat_artifact_turns(artifact_id,run_id,version,excerpt)
          VALUES(${id},${runId},${version},${artifactCardText(saved)})
          ON CONFLICT(artifact_id,run_id) DO UPDATE SET version=excluded.version,excerpt=excluded.excerpt`;
      }
      return saved;
    },
    sql.withTransaction,
    Effect.catchTags({ SqlError: (cause) => Effect.fail(storage(cause)) }),
  );
  const create = Effect.fn("MatterChatArtifacts.create")(function* (
    threadId: string,
    input: MatterChatArtifactCreateRequest,
    runId?: string | null,
  ) {
    return yield* write(threadId, yield* randomUuidV4, input, runId);
  });
  const refreshShare = Effect.fn("MatterChatArtifacts.refreshShare")(function* (
    revision: MatterChatArtifactDetail,
  ) {
    const share = yield* activeShare(revision.id);
    if (!share) return false;
    if (share.key) {
      const isUp = yield* Publisher.republish(publisher, {
        keys: [share.key],
        revision: { ...revision, followLatest: true },
        expiresAt: share.expiresAt,
      });
      if (!isUp) {
        yield* sql`DELETE FROM matter_chat_artifact_shares WHERE artifact_id=${revision.id}`.pipe(
          Effect.mapError(storage),
        );
        return false;
      }
    }
    // Only advance the live version once the remote accepted it, or the host serves it locally.
    yield* sql`UPDATE matter_chat_artifact_shares SET version=${revision.version},follow_latest=1
      WHERE artifact_id=${revision.id}`.pipe(Effect.mapError(storage));
    return true;
  });
  const update = Effect.fn("MatterChatArtifacts.update")(function* (
    threadId: string,
    id: string,
    input: MatterChatArtifactUpdateRequest,
    runId?: string | null,
  ) {
    const revision = yield* write(threadId, id, input, runId);
    yield* refreshShare(revision).pipe(
      Effect.catch(() => Effect.logWarning("Failed to refresh a shared chat artifact")),
    );
    return revision;
  }, publisher.serialize);
  const trash = Effect.fn("MatterChatArtifacts.trash")(
    function* (threadId: string, id: string, expectedVersion?: number) {
      const head = yield* read(threadId, id);
      if (expectedVersion !== undefined && expectedVersion !== head.version)
        return yield* failure("conflict");
      yield* unpublish(id);
      yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`DELETE FROM matter_chat_artifact_shares WHERE artifact_id=${id}`;
          yield* sql`UPDATE matter_chat_artifacts SET trashed_at=${yield* now} WHERE id=${id} AND thread_id=${threadId} AND trashed_at IS NULL`;
        }),
      );
    },
    publisher.serialize,
    Effect.catchTags({ SqlError: (cause) => Effect.fail(storage(cause)) }),
  );
  const restore = Effect.fn("MatterChatArtifacts.restore")(
    function* (threadId: string, id: string) {
      const [row] =
        yield* sql`UPDATE matter_chat_artifacts SET trashed_at=NULL WHERE thread_id=${threadId} AND id=${id} AND trashed_at IS NOT NULL RETURNING id`;
      if (!row) return yield* failure("not_found");
      return yield* read(threadId, id);
    },
    sql.withTransaction,
    Effect.catchTags({ SqlError: (cause) => Effect.fail(storage(cause)) }),
  );
  const purge = Effect.fn("MatterChatArtifacts.purge")(
    function* (threadId: string, id: string, expectedVersion?: number) {
      const [row] = yield* sql`DELETE FROM matter_chat_artifacts
        WHERE thread_id=${threadId} AND id=${id} AND trashed_at IS NOT NULL
        AND version=COALESCE(${expectedVersion ?? null},version) RETURNING id`;
      if (row) return;
      const [head] = yield* sql`SELECT 1 FROM matter_chat_artifacts
        WHERE thread_id=${threadId} AND id=${id} AND trashed_at IS NOT NULL`;
      return yield* failure(head ? "conflict" : "not_found");
    },
    sql.withTransaction,
    Effect.catchTags({ SqlError: (cause) => Effect.fail(storage(cause)) }),
  );
  return {
    activeShare,
    refreshShare,
    unpublish,
    create,
    update,
    list,
    listWithTurns,
    listVersions,
    read,
    trash,
    restore,
    purge,
  };
});
export class MatterChatArtifacts extends Context.Service<
  MatterChatArtifacts,
  Effect.Success<typeof make>
>()("t3/matter/artifacts/MatterChatArtifacts") {}
export const layer = Layer.effect(MatterChatArtifacts, make).pipe(Layer.provide(tables));
