import * as Publisher from "./ArtifactSharePublisher.ts";
import type {
  MatterChatArtifactShareRequest,
  MatterChatArtifactDetail,
  ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { base64UrlEncode } from "../../auth/utils.ts";
import * as ServerConfig from "../../config.ts";
import { OrchestratorV2 } from "../../orchestration-v2/Orchestrator.ts";
import { removeCanvasTurnHistories } from "../design/canvasTurnHistory.ts";
import * as Bots from "../bots/artifacts/MatterBotArtifactShares.ts";
import * as Artifacts from "./MatterChatArtifacts.ts";
import { failure, isUniqueConstraint, publishedKey, storage } from "./MatterChatArtifacts.ts";

const make = Effect.gen(function* () {
  const publisher = yield* Publisher.optional;
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  const digest = yield* Digest.Digest;
  const hash = (token: string) => digest.digestHex(Digest.sha256, Buffer.from(token));
  const artifacts = yield* Artifacts.MatterChatArtifacts;
  const bots = yield* Bots.MatterBotArtifactShares;
  const served = sql`CASE WHEN s.follow_latest THEN a.version ELSE s.version END`;
  const now = Effect.map(DateTime.now, DateTime.formatIso);
  // The chat an artifact came from, then the chats that chat works for as a subagent.
  const parents = sql`SELECT json_extract(t.payload_json,'$.lineage.parentThreadId')
    FROM chat JOIN orchestration_v2_projection_threads t ON t.thread_id=chat.id
    WHERE json_extract(t.payload_json,'$.lineage.relationshipToParent')='subagent'`;
  const chatDeleted = sql`EXISTS (
    WITH RECURSIVE chat(id) AS (SELECT a.thread_id UNION ${parents})
    SELECT 1 FROM chat JOIN orchestration_v2_projection_threads t ON t.thread_id=chat.id WHERE t.deleted_at IS NOT NULL)`;
  const status = Effect.fn("MatterChatArtifactShares.status")(function* (
    threadId: string,
    id: string,
  ) {
    yield* artifacts.read(threadId, id);
    const share = yield* artifacts.activeShare(id);
    if (!share) return null;
    const { slug, version, expiresAt } = share;
    return { slug, version, expiresAt, followLatest: true };
  });
  const create = Effect.fn("MatterChatArtifactShares.create")(
    function* (threadId: string, id: string, input: MatterChatArtifactShareRequest) {
      const head = yield* artifacts.read(threadId, id);
      const { expectedVersion, slug = null, expiresInDays = 7 } = input;
      if (head.version !== expectedVersion) return yield* failure("conflict");
      if (slug) {
        yield* bots.checkSlug(slug);
        yield* sql`DELETE FROM matter_chat_artifact_shares WHERE slug=${slug} AND expires_at<=${yield* now}`;
        const [taken] =
          yield* sql`SELECT 1 FROM matter_chat_artifact_shares WHERE slug=${slug} AND artifact_id!=${id}`;
        if (taken) return yield* failure("conflict");
      }
      const previous = yield* artifacts.activeShare(id);
      const token = base64UrlEncode(yield* random.randomBytes(32));
      const tokenHash = yield* hash(token);
      const key = Publisher.chatKey({ slug, token });
      const expiresAt =
        expiresInDays === null
          ? null
          : DateTime.formatIso(DateTime.add(yield* DateTime.now, { days: expiresInDays }));
      yield* Publisher.replace(
        publisher,
        previous?.key ?? null,
        key,
        { ...head, followLatest: true },
        expiresAt,
        (
          published,
        ) => sql`INSERT INTO matter_chat_artifact_shares(artifact_id,version,token,slug,expires_at,follow_latest,publish_key)
 VALUES(${id},${expectedVersion},${tokenHash},${slug},${expiresAt},1,${published && !slug ? key : null})
 ON CONFLICT(artifact_id) DO UPDATE SET
   version=excluded.version,token=excluded.token,slug=excluded.slug,
   expires_at=excluded.expires_at,follow_latest=excluded.follow_latest,publish_key=excluded.publish_key`,
      );
      return { token, version: expectedVersion, slug, expiresAt, followLatest: true };
    },
    publisher.serialize,
    Effect.catchTags({
      SqlError: (cause) =>
        Effect.fail(isUniqueConstraint(cause) ? failure("conflict") : storage(cause)),
    }),
  );
  const refresh = Effect.fn("MatterChatArtifactShares.refresh")(function* (
    threadId: string,
    id: string,
    expectedVersion: number,
  ) {
    const head = yield* artifacts.read(threadId, id);
    if (head.version !== expectedVersion) return yield* failure("conflict");
    if (!(yield* artifacts.refreshShare(head))) return yield* failure("not_found");
  }, publisher.serialize);
  const revoke = Effect.fn("MatterChatArtifactShares.revoke")(function* (
    threadId: string,
    id: string,
  ) {
    yield* artifacts.read(threadId, id);
    yield* artifacts.unpublish(id);
    yield* sql`DELETE FROM matter_chat_artifact_shares WHERE artifact_id=${id}`.pipe(
      Effect.mapError(storage),
    );
  }, publisher.serialize);
  /** The chats whose deletion would end a link: a guest link or a shared artifact. */
  const linkedChats = Effect.fn("MatterChatArtifactShares.linkedChats")(function* () {
    const at = yield* now;
    const rows = yield* sql<{ id: string }>`
      WITH RECURSIVE chat(id) AS (
        SELECT a.thread_id
        FROM matter_chat_artifact_shares s JOIN matter_chat_artifacts a ON a.id=s.artifact_id
        WHERE a.trashed_at IS NULL AND (s.expires_at IS NULL OR s.expires_at>${at})
        UNION ${parents})
      SELECT id FROM chat
      UNION SELECT thread_id FROM orchestration_v2_projection_threads
      WHERE deleted_at IS NULL AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.guestShare.id') END IS NOT NULL
        AND coalesce(json_extract(payload_json,'$.guestShare.expiresAt')>${at},1)`.pipe(
      Effect.mapError(storage),
    );
    return rows.map((row) => row.id);
  });
  /** `resolve` refuses these at once; this also removes the copies on a share domain. */
  const revokeDeletedChats = Effect.fn("MatterChatArtifactShares.revokeDeletedChats")(function* () {
    const rows = yield* sql<{ id: string; key: string | null }>`
      SELECT s.artifact_id AS id,${publishedKey(sql)} AS key
      FROM matter_chat_artifact_shares s JOIN matter_chat_artifacts a ON a.id=s.artifact_id
      WHERE ${chatDeleted}`.pipe(Effect.mapError(storage));
    if (rows.length === 0) return;
    yield* publisher.unpublish(rows.flatMap(({ key }) => key ?? []));
    yield* sql`DELETE FROM matter_chat_artifact_shares
      WHERE artifact_id IN ${sql.in(rows.map((row) => row.id))}`.pipe(Effect.mapError(storage));
  }, publisher.serialize);
  /**
   * An artifact opens only in its own chat, so a deleted chat's go once their links are down.
   * Returns every deleted chat, for what is kept for one outside the database.
   */
  const purgeDeletedChats = Effect.fn("MatterChatArtifactShares.purgeDeletedChats")(function* () {
    const deleted = sql`FROM orchestration_v2_projection_threads WHERE deleted_at IS NOT NULL`;
    yield* sql`DELETE FROM matter_chat_artifacts WHERE thread_id IN (SELECT thread_id ${deleted})
      AND id NOT IN (SELECT artifact_id FROM matter_chat_artifact_shares)`;
    const rows = yield* sql<{ id: ThreadId }>`SELECT thread_id AS id ${deleted}`;
    return new Set(rows.map((row) => row.id));
  }, Effect.mapError(storage));
  const resolve = Effect.fn("MatterChatArtifactShares.resolve")(function* (
    key: string,
    bySlug: boolean,
  ) {
    const [row] = yield* sql<
      Pick<MatterChatArtifactDetail, "kind" | "title" | "content" | "version"> & {
        followLatest: number;
      }
    >`SELECT a.kind,v.title,v.content,v.version,s.follow_latest AS followLatest FROM matter_chat_artifact_shares s JOIN matter_chat_artifacts a ON a.id=s.artifact_id
 JOIN matter_chat_artifact_versions v ON v.artifact_id=a.id AND v.version=${served}
 WHERE ${bySlug ? sql`s.slug=${key}` : sql`s.token=${yield* hash(key)}`} AND a.trashed_at IS NULL AND (s.expires_at IS NULL OR s.expires_at>${yield* now}) AND NOT ${chatDeleted}`.pipe(
      Effect.mapError(storage),
    );
    if (row) return { ...row, followLatest: row.followLatest === 1 };
    return yield* bots.resolve(key, bySlug);
  });
  return {
    status,
    create,
    refresh,
    revoke,
    linkedChats,
    revokeDeletedChats,
    purgeDeletedChats,
    resolve,
  };
});
export class MatterChatArtifactShares extends Context.Service<
  MatterChatArtifactShares,
  Effect.Success<typeof make>
>()("t3/matter/artifacts/MatterChatArtifactShares") {}
export const layer = Layer.effect(MatterChatArtifactShares, make).pipe(
  Layer.provide([Artifacts.layer, Bots.layer]),
);
/** At start, as chats are deleted, and on a slow tick for a share domain that was unreachable. */
export const layerDeletedChats = Layer.effectDiscard(
  Effect.gen(function* () {
    const { streamDomainEvents } = yield* OrchestratorV2;
    const { stateDir } = yield* ServerConfig.ServerConfig;
    const shares = yield* MatterChatArtifactShares;
    yield* Stream.merge(
      Stream.tick("15 minutes"),
      Stream.filter(streamDomainEvents, (event) => event.type === "thread.deleted"),
    ).pipe(
      Stream.runForEach(() =>
        shares.revokeDeletedChats().pipe(
          Effect.catch((cause) =>
            Effect.logWarning("Failed to take down a deleted chat's share links", cause),
          ),
          Effect.andThen(shares.purgeDeletedChats()),
          Effect.andThen((deleted) =>
            Effect.tryPromise({
              try: () => removeCanvasTurnHistories(stateDir, deleted),
              catch: storage,
            }),
          ),
          Effect.catch((cause) =>
            Effect.logWarning("Failed to remove a deleted chat's artifacts", cause),
          ),
        ),
      ),
      Effect.forkScoped,
    );
  }),
).pipe(Layer.provide(layer));
