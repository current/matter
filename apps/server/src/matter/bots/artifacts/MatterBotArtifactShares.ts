import * as Publisher from "../../artifacts/ArtifactSharePublisher.ts";
import { decodeHostedKey, hostedUrl, isHostedKey } from "../../artifacts/HostedPages.ts";
import type {
  MatterBotArtifactDetail,
  MatterBotArtifactShare,
  MatterBotArtifactShareRequest,
} from "@t3tools/contracts/matterBotArtifacts";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { base64UrlEncode } from "../../../auth/utils.ts";
import * as Addons from "../../../bots/AddonConfigService.ts";
import * as Bots from "../MatterBotService.ts";
import { MatterBotError } from "../MatterBotStore.ts";
import * as BotArtifacts from "./MatterBotArtifacts.ts";

import { isUniqueConstraint, tables } from "../../artifacts/MatterChatArtifacts.ts";

type ShareMode = { followLatest: 0 | 1 | null };
type ShareRow = ShareMode &
  (Pick<MatterBotArtifactShare, "version" | "expiresAt"> | { version: null; expiresAt: null });
type Revision = Pick<MatterBotArtifactDetail, "botId" | "kind" | "title" | "content" | "version">;
const storage = (cause: unknown) => new MatterBotError({ reason: "storage", cause });

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const bots = yield* Bots.MatterBotService;
  const addons = yield* Addons.AddonConfigService;
  const random = yield* SecureRandom.SecureRandom;
  const digest = yield* Digest.Digest;
  const hash = (token: string) => digest.digestHex(Digest.sha256, Buffer.from(token));

  const publisher = yield* Publisher.optional;
  const artifacts = yield* BotArtifacts.MatterBotArtifacts;
  // Older hosts can replace the token without updating the link metadata.
  const follows = sql`s.follow_latest_hash = s.token_hash`;
  const servedVersion = sql`CASE WHEN ${follows} THEN a.version ELSE s.version END`;

  // Bind to the persisted add-on state so an off/on cycle cannot resurrect a link after restart.
  const addonStamp = Effect.gen(function* () {
    const state = yield* addons.getEnablement("matter-bots").pipe(Effect.mapError(storage));
    if (!state.enabled) return yield* new MatterBotError({ reason: "disabled" });
    return state.updatedAt;
  });

  // A previously shared artifact link stays revoked even when its owner returns to the roster.
  const shareStamp = Effect.fnUntraced(function* (botId: string) {
    const stamp = yield* addonStamp;
    const { lastRestore } = yield* bots.get(botId);
    return lastRestore ? `${stamp ?? ""}/${lastRestore.archivedAt}` : stamp;
  });

  const status = Effect.fn("MatterBotArtifactShares.status")(function* (botId: string, id: string) {
    const stamp = yield* shareStamp(botId);
    const now = DateTime.formatIso(yield* DateTime.now);
    const [row] = yield* sql<ShareRow & { slug: string | null; key: string | null }>`
      SELECT CASE WHEN s.slug_hash=s.token_hash THEN s.slug END AS slug, s.publish_key AS key, s.version, s.expires_at AS expiresAt, COALESCE(${follows},1) AS followLatest
      FROM matter_bot_artifacts a
      LEFT JOIN matter_bot_artifact_shares s ON s.artifact_id=a.id
        AND s.expires_at>${now} AND s.addon_stamp IS ${stamp}
      WHERE a.bot_id=${botId} AND a.id=${id}`.pipe(Effect.mapError(storage));
    if (!row) return yield* new MatterBotError({ reason: "not_found" });
    if (row.version === null) return null;
    const { slug: ownSlug, key, ...rest } = row;
    // An older host replaces the link without clearing the key, and always sets its own slug or none.
    const hosted = row.followLatest === 1 ? decodeHostedKey(key) : null;
    const slug = hosted?.name ?? ownSlug;
    return {
      ...rest,
      ...(slug ? { slug } : {}),
      ...(hosted ? { hosted: true, url: hostedUrl(hosted) } : {}),
      followLatest: row.followLatest === 1,
    };
  });

  const checkSlug = Effect.fn("MatterBotArtifactShares.checkSlug")(function* (
    slug: string,
    exceptId?: string,
  ) {
    const now = DateTime.formatIso(yield* DateTime.now);
    const rows = yield* sql<{
      botId: string | null;
      id: string;
      live: number;
    }>`SELECT a.bot_id AS botId, s.artifact_id AS id,
        (s.slug_hash = s.token_hash AND s.expires_at > ${now}) AS live
      FROM matter_bot_artifact_shares s
      LEFT JOIN matter_bot_artifacts a ON a.id = s.artifact_id
      WHERE s.slug = ${slug}`.pipe(Effect.mapError(storage));
    for (const other of rows) {
      if (other.id === exceptId) continue;
      if (other.live === 1 && other.botId !== null) {
        const active = yield* status(other.botId, other.id).pipe(
          Effect.catchIf(
            (e) => e.reason === "not_found" || e.reason === "disabled",
            () => Effect.succeed(null),
          ),
        );
        if (active) return yield* new MatterBotError({ reason: "conflict" });
      }
      yield* sql`UPDATE matter_bot_artifact_shares SET slug=NULL, slug_hash=NULL, publish_key=NULL WHERE artifact_id=${other.id}`.pipe(
        Effect.mapError(storage),
      );
    }
  });
  const create = Effect.fn("MatterBotArtifactShares.create")(
    function* (botId: string, id: string, input: MatterBotArtifactShareRequest) {
      const { expectedVersion } = input;
      const stamp = yield* shareStamp(botId);
      const head = yield* artifacts.read(botId, id);
      if (head.version !== expectedVersion)
        return yield* new MatterBotError({ reason: "conflict" });
      const isHosted = input.host === "matter";
      const ownSlug = isHosted ? undefined : input.slug;
      if (ownSlug) {
        yield* checkSlug(ownSlug, id);
        const [chat] = yield* sql`SELECT 1 FROM matter_chat_artifact_shares s
            JOIN matter_chat_artifacts a ON a.id=s.artifact_id
            WHERE s.slug=${ownSlug} AND a.trashed_at IS NULL
              AND (s.expires_at IS NULL OR s.expires_at>${DateTime.formatIso(yield* DateTime.now)})`;
        if (chat) return yield* new MatterBotError({ reason: "conflict" });
      }
      const token = base64UrlEncode(yield* random.randomBytes(32));
      const tokenHash = yield* hash(token);
      const expiresAt = DateTime.formatIso(DateTime.add(yield* DateTime.now, { days: 7 }));
      const previous = yield* artifacts.activeShare(id);
      const claimed = isHosted
        ? yield* publisher.claimHosted(input.slug ?? null, previous?.key ?? null)
        : Publisher.botKey(input.slug, token);
      const { key } = yield* Publisher.replace(
        publisher,
        previous?.key ?? null,
        claimed,
        { ...head, followLatest: true },
        expiresAt,
        (key, published) => sql`INSERT INTO matter_bot_artifact_shares(
          artifact_id,version,token_hash,expires_at,addon_stamp,follow_latest_hash,slug,slug_hash,publish_key
        )
        VALUES(${id},${expectedVersion},${tokenHash},${expiresAt},${stamp},${tokenHash},${ownSlug ?? null},${ownSlug ? tokenHash : null},${published ? key : null})
        ON CONFLICT(artifact_id) DO UPDATE SET version=excluded.version, token_hash=excluded.token_hash,
          expires_at=excluded.expires_at, addon_stamp=excluded.addon_stamp,
          slug=excluded.slug,slug_hash=excluded.slug_hash,follow_latest_hash=excluded.follow_latest_hash,publish_key=excluded.publish_key`,
      );
      const hosted = decodeHostedKey(key);
      return {
        token: hosted ? "" : token,
        ...(hosted ? { hosted: true, url: hostedUrl(hosted) } : {}),
        ...(input.slug ? { slug: input.slug } : {}),
        version: expectedVersion,
        expiresAt,
        followLatest: true,
      };
    },
    publisher.serialize,
    Effect.catchTags({
      SqlError: (cause) =>
        Effect.fail(
          isUniqueConstraint(cause) ? new MatterBotError({ reason: "conflict" }) : storage(cause),
        ),
    }),
  );

  const refresh = Effect.fn("MatterBotArtifactShares.refresh")(function* (
    botId: string,
    id: string,
    expectedVersion: number,
  ) {
    const head = yield* artifacts.read(botId, id);
    if (head.version !== expectedVersion) return yield* new MatterBotError({ reason: "conflict" });
    if (!(yield* status(botId, id)) || !(yield* artifacts.refreshShare(head)))
      return yield* new MatterBotError({ reason: "not_found" });
  }, publisher.serialize);

  const revoke = Effect.fn("MatterBotArtifactShares.revoke")(
    function* (botId: string, id: string) {
      const [row] =
        yield* sql`SELECT 1 FROM matter_bot_artifacts WHERE bot_id=${botId} AND id=${id}`;
      if (!row) return yield* new MatterBotError({ reason: "not_found" });
      yield* artifacts.unpublish(id);
      yield* sql`DELETE FROM matter_bot_artifact_shares WHERE artifact_id=${id}`;
    },
    publisher.serialize,
    Effect.catchTags({ SqlError: (cause) => Effect.fail(storage(cause)) }),
  );

  const resolve = Effect.fn("MatterBotArtifactShares.resolve")(function* (
    token: string,
    bySlug = false,
  ) {
    const lookup = bySlug
      ? sql`s.slug=${token} AND s.slug_hash=s.token_hash`
      : sql`s.token_hash=${yield* hash(token)}`;
    const now = DateTime.formatIso(yield* DateTime.now);
    const [row] = yield* sql<Revision & ShareMode & { stamp: string | null }>`
      SELECT a.bot_id AS botId, a.kind, v.title, v.content, v.version, s.addon_stamp AS stamp,
        ${follows} AS followLatest
      FROM matter_bot_artifact_shares s JOIN matter_bot_artifacts a ON a.id=s.artifact_id
      JOIN matter_bot_artifact_versions v ON v.artifact_id=s.artifact_id AND v.version=${servedVersion}
      WHERE ${lookup} AND s.expires_at>${now}`.pipe(Effect.mapError(storage));
    if (!row || row.stamp !== (yield* shareStamp(row.botId)))
      return yield* new MatterBotError({ reason: "not_found" });
    const { title, content, kind, version, followLatest } = row;
    return { title, content, kind, version, followLatest: followLatest === 1 };
  });

  /** Links on Matter's page host that still count: not a retired bot's, nor from before the add-on was off. */
  const hostedLinks = Effect.fn("MatterBotArtifactShares.hostedLinks")(function* () {
    const at = DateTime.formatIso(yield* DateTime.now);
    const rows = yield* sql<{ id: string; botId: string; version: number }>`
      SELECT a.id,a.bot_id AS botId,a.version FROM matter_bot_artifact_shares s
      JOIN matter_bot_artifacts a ON a.id=s.artifact_id
      WHERE s.publish_key IS NOT NULL AND s.expires_at>${at}`.pipe(Effect.mapError(storage));
    const links = yield* Effect.forEach(rows, ({ id, botId, version }) =>
      Effect.gen(function* () {
        const key = (yield* artifacts.activeShare(id))?.key;
        if (!isHostedKey(key)) return [];
        const share = yield* status(botId, id).pipe(
          Effect.catchIf(
            ({ reason }) => reason === "not_found" || reason === "disabled",
            () => Effect.succeed(null),
          ),
        );
        if (!share) return [];
        const refresh = Effect.flatMap(artifacts.read(botId, id), artifacts.refreshShare);
        return [{ key, stale: share.version < version, refresh }];
      }),
    );
    return links.flat();
  });

  return { status, create, refresh, revoke, resolve, checkSlug, hostedLinks };
});

export class MatterBotArtifactShares extends Context.Service<
  MatterBotArtifactShares,
  Effect.Success<typeof make>
>()("t3/matter/bots/artifacts/MatterBotArtifactShares") {}

export const layer = Layer.effect(MatterBotArtifactShares, make).pipe(
  Layer.provide([tables, BotArtifacts.layer]),
);
