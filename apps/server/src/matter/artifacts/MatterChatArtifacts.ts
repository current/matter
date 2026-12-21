import * as Publisher from "./ArtifactSharePublisher.ts";
import type {
  MatterChatArtifact,
  MatterChatArtifactCreateRequest,
  MatterChatArtifactUpdateRequest,
  MatterChatArtifactDetail,
  MatterChatArtifactVersion,
} from "@t3tools/contracts";
import { randomUuidV4 } from "@t3tools/provider-core/server/randomUuid";
import { parseAndValidateMatterUiSpec } from "@t3tools/shared/matterJsonRenderCatalog";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as SqlClient from "effect/sql/SqlClient";
import { MatterBotError } from "../bots/MatterBotStore.ts";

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
    yield* sql`CREATE TABLE IF NOT EXISTS matter_chat_artifact_shares(
 artifact_id TEXT PRIMARY KEY NOT NULL, version INTEGER NOT NULL, token TEXT UNIQUE NOT NULL,
 slug TEXT UNIQUE,expires_at TEXT,follow_latest INTEGER NOT NULL,
 FOREIGN KEY(artifact_id,version) REFERENCES matter_chat_artifact_versions(artifact_id,version) ON DELETE CASCADE)`;
  }),
);

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const publisher = yield* Publisher.optional;
  const activeShare = Effect.fn("MatterChatArtifacts.activeShare")(function* (id: string) {
    const [row] = yield* sql<{
      slug: string | null;
      token: string;
      version: number;
      expiresAt: string | null;
    }>`
      SELECT slug,token,version,expires_at AS expiresAt FROM matter_chat_artifact_shares
      WHERE artifact_id=${id} AND (expires_at IS NULL OR expires_at>${yield* now})`.pipe(
      Effect.mapError(storage),
    );
    return row;
  });
  const unpublish = Effect.fn("MatterChatArtifacts.unpublish")(function* (id: string) {
    const share = yield* activeShare(id);
    if (share) yield* publisher.unpublish([Publisher.chatKey(share)]);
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
    ) {
      const bytes = Buffer.byteLength(input.content);
      if (bytes > 262144) return yield* failure("limit");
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
      return yield* read(threadId, id);
    },
    sql.withTransaction,
    Effect.catchTags({ SqlError: (cause) => Effect.fail(storage(cause)) }),
  );
  const create = Effect.fn("MatterChatArtifacts.create")(function* (
    threadId: string,
    input: MatterChatArtifactCreateRequest,
  ) {
    return yield* write(threadId, yield* randomUuidV4, input);
  });
  const refreshShare = Effect.fn("MatterChatArtifacts.refreshShare")(function* (
    revision: MatterChatArtifactDetail,
  ) {
    const share = yield* activeShare(revision.id);
    if (!share) return false;
    yield* publisher.publish({
      keys: [Publisher.chatKey(share)],
      revision: { ...revision, followLatest: true },
      expiresAt: share.expiresAt,
    });
    // Only advance the live version once the remote accepted it, or the host serves it locally.
    yield* sql`UPDATE matter_chat_artifact_shares SET version=${revision.version},follow_latest=1
      WHERE artifact_id=${revision.id} AND token=${share.token}`.pipe(Effect.mapError(storage));
    return true;
  });
  const update = Effect.fn("MatterChatArtifacts.update")(function* (
    threadId: string,
    id: string,
    input: MatterChatArtifactUpdateRequest,
  ) {
    const revision = yield* write(threadId, id, input);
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
