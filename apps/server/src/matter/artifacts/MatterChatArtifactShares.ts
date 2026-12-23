import * as Publisher from "./ArtifactSharePublisher.ts";
import type { MatterChatArtifactShareRequest, MatterChatArtifactDetail } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { base64UrlEncode } from "../../auth/utils.ts";
import { OrchestratorV2 } from "../../orchestration-v2/Orchestrator.ts";
import * as Bots from "../bots/artifacts/MatterBotArtifactShares.ts";
import * as Artifacts from "./MatterChatArtifacts.ts";
import { failure, isUniqueConstraint, storage } from "./MatterChatArtifacts.ts";

const make = Effect.gen(function* () {
  const publisher = yield* Publisher.optional;
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  const artifacts = yield* Artifacts.MatterChatArtifacts;
  const bots = yield* Bots.MatterBotArtifactShares;
  const served = sql`CASE WHEN s.follow_latest THEN a.version ELSE s.version END`;
  const now = Effect.map(DateTime.now, DateTime.formatIso);
  const status = Effect.fn("MatterChatArtifactShares.status")(function* (
    threadId: string,
    id: string,
  ) {
    yield* artifacts.read(threadId, id);
    const share = yield* artifacts.activeShare(id);
    return share ? { ...share, followLatest: true } : null;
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
      const expiresAt =
        expiresInDays === null
          ? null
          : DateTime.formatIso(DateTime.add(yield* DateTime.now, { days: expiresInDays }));
      yield* Publisher.replace(
        publisher,
        previous ? Publisher.chatKey(previous) : null,
        Publisher.chatKey({ slug, token }),
        { ...head, followLatest: true },
        expiresAt,
        () => sql`INSERT INTO matter_chat_artifact_shares(artifact_id,version,token,slug,expires_at,follow_latest)
 VALUES(${id},${expectedVersion},${token},${slug},${expiresAt},1)
 ON CONFLICT(artifact_id) DO UPDATE SET
   version=excluded.version,token=excluded.token,slug=excluded.slug,
   expires_at=excluded.expires_at,follow_latest=excluded.follow_latest`,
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
  const countActiveForThread = Effect.fn("MatterChatArtifactShares.countActiveForThread")(
    function* (threadId: string) {
      const [row] = yield* sql<{ count: number }>`
        SELECT COUNT(*) AS count
        FROM matter_chat_artifact_shares s
        JOIN matter_chat_artifacts a ON a.id = s.artifact_id
        WHERE a.thread_id = ${threadId}
          AND a.trashed_at IS NULL
          AND (s.expires_at IS NULL OR s.expires_at > ${yield* now})`.pipe(
        Effect.mapError(storage),
      );
      return row?.count ?? 0;
    },
  );
  const revokeForThread = Effect.fn("MatterChatArtifactShares.revokeForThread")(function* (
    threadId: string,
  ) {
    const rows = yield* sql<{ slug: string | null; token: string }>`
      SELECT s.slug, s.token
      FROM matter_chat_artifact_shares s
      JOIN matter_chat_artifacts a ON a.id = s.artifact_id
      WHERE a.thread_id = ${threadId}`.pipe(Effect.mapError(storage));
    if (rows.length === 0) return;
    yield* publisher.unpublish(rows.map((row) => Publisher.chatKey(row))).pipe(
      Effect.catch((cause) =>
        Effect.logWarning("Failed to unpublish artifact shares for deleted thread", {
          threadId,
          cause,
        }),
      ),
    );
    yield* sql`DELETE FROM matter_chat_artifact_shares
      WHERE artifact_id IN (SELECT id FROM matter_chat_artifacts WHERE thread_id = ${threadId})`.pipe(
      Effect.mapError(storage),
    );
  }, publisher.serialize);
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
 WHERE ${bySlug ? sql`s.slug=${key}` : sql`s.token=${key}`} AND a.trashed_at IS NULL AND (s.expires_at IS NULL OR s.expires_at>${yield* now})`.pipe(
      Effect.mapError(storage),
    );
    if (row) return { ...row, followLatest: row.followLatest === 1 };
    return yield* bots.resolve(key, bySlug);
  });
  return { status, create, refresh, revoke, countActiveForThread, revokeForThread, resolve };
});
export class MatterChatArtifactShares extends Context.Service<
  MatterChatArtifactShares,
  Effect.Success<typeof make>
>()("t3/matter/artifacts/MatterChatArtifactShares") {}
export const layer = Layer.effect(MatterChatArtifactShares, make).pipe(
  Layer.provide([Artifacts.layer, Bots.layer]),
);
export const layerThreadDeletionRevocation = Layer.effectDiscard(
  Effect.gen(function* () {
    const orchestrator = yield* OrchestratorV2;
    const shares = yield* MatterChatArtifactShares;
    yield* Stream.runForEach(orchestrator.streamDomainEvents, (event) =>
      event.type === "thread.deleted"
        ? shares.revokeForThread(event.threadId).pipe(
            Effect.catch((cause) =>
              Effect.logWarning("Failed to revoke artifact shares for deleted thread", {
                threadId: event.threadId,
                cause,
              }),
            ),
          )
        : Effect.void,
    ).pipe(Effect.forkScoped);
  }),
).pipe(Layer.provide(layer));
