import type {
  MatterBotArtifactDetail,
  MatterBotArtifactShare,
  MatterBotArtifactShareRequest,
} from "@t3tools/contracts";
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

  yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_artifact_shares (
    artifact_id TEXT PRIMARY KEY NOT NULL, version INTEGER NOT NULL,
    token_hash TEXT UNIQUE NOT NULL, expires_at TEXT NOT NULL, addon_stamp TEXT, follow_latest_hash TEXT,
    FOREIGN KEY(artifact_id, version) REFERENCES matter_bot_artifact_versions(artifact_id, version) ON DELETE CASCADE
  )`;

  const columns = yield* sql<{ name: string }>`PRAGMA table_info(matter_bot_artifact_shares)`;
  if (!columns.some((column) => column.name === "follow_latest_hash")) {
    yield* sql`ALTER TABLE matter_bot_artifact_shares ADD COLUMN follow_latest_hash TEXT`;
  }

  // Older hosts replace the token without touching new columns. Bind opt-in to this link alone.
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
    const [row] = yield* sql<ShareRow>`
      SELECT ${servedVersion} AS version, s.expires_at AS expiresAt, ${follows} AS followLatest
      FROM matter_bot_artifacts a
      LEFT JOIN matter_bot_artifact_shares s ON s.artifact_id=a.id
        AND s.expires_at>${now} AND s.addon_stamp IS ${stamp}
      WHERE a.bot_id=${botId} AND a.id=${id}`.pipe(Effect.mapError(storage));
    if (!row) return yield* new MatterBotError({ reason: "not_found" });
    return row.version === null ? null : { ...row, followLatest: row.followLatest === 1 };
  });

  const create = Effect.fn("MatterBotArtifactShares.create")(
    function* (botId: string, id: string, input: MatterBotArtifactShareRequest) {
      const { expectedVersion, followLatest = false } = input;
      const stamp = yield* shareStamp(botId);
      const [head] = yield* sql<{ version: number }>`SELECT version FROM matter_bot_artifacts
        WHERE bot_id=${botId} AND id=${id}`;
      if (!head) return yield* new MatterBotError({ reason: "not_found" });
      if (head.version !== expectedVersion)
        return yield* new MatterBotError({ reason: "conflict" });
      const token = base64UrlEncode(yield* random.randomBytes(32));
      const tokenHash = yield* hash(token);
      const expiresAt = DateTime.formatIso(DateTime.add(yield* DateTime.now, { days: 7 }));
      yield* sql`INSERT INTO matter_bot_artifact_shares(
          artifact_id,version,token_hash,expires_at,addon_stamp,follow_latest_hash
        )
        VALUES(${id},${expectedVersion},${tokenHash},${expiresAt},${stamp},${followLatest ? tokenHash : null})
        ON CONFLICT(artifact_id) DO UPDATE SET version=excluded.version, token_hash=excluded.token_hash,
          expires_at=excluded.expires_at, addon_stamp=excluded.addon_stamp,
          follow_latest_hash=excluded.follow_latest_hash`;
      return { token, version: expectedVersion, expiresAt, followLatest };
    },
    sql.withTransaction,
    Effect.catchTags({ SqlError: (cause) => Effect.fail(storage(cause)) }),
  );

  const revoke = Effect.fn("MatterBotArtifactShares.revoke")(
    function* (botId: string, id: string) {
      const [row] =
        yield* sql`SELECT 1 FROM matter_bot_artifacts WHERE bot_id=${botId} AND id=${id}`;
      if (!row) return yield* new MatterBotError({ reason: "not_found" });
      yield* sql`DELETE FROM matter_bot_artifact_shares WHERE artifact_id=${id}`;
    },
    sql.withTransaction,
    Effect.catchTags({ SqlError: (cause) => Effect.fail(storage(cause)) }),
  );

  const resolve = Effect.fn("MatterBotArtifactShares.resolve")(function* (token: string) {
    const tokenHash = yield* hash(token);
    const now = DateTime.formatIso(yield* DateTime.now);
    const [row] = yield* sql<Revision & ShareMode & { stamp: string | null }>`
      SELECT a.bot_id AS botId, a.kind, v.title, v.content, v.version, s.addon_stamp AS stamp,
        ${follows} AS followLatest
      FROM matter_bot_artifact_shares s JOIN matter_bot_artifacts a ON a.id=s.artifact_id
      JOIN matter_bot_artifact_versions v ON v.artifact_id=s.artifact_id AND v.version=${servedVersion}
      WHERE s.token_hash=${tokenHash} AND s.expires_at>${now}`.pipe(Effect.mapError(storage));
    if (!row || row.stamp !== (yield* shareStamp(row.botId)))
      return yield* new MatterBotError({ reason: "not_found" });
    const { title, content, kind, version, followLatest } = row;
    return { title, content, kind, version, followLatest: followLatest === 1 };
  });

  return { status, create, revoke, resolve };
});

export class MatterBotArtifactShares extends Context.Service<
  MatterBotArtifactShares,
  Effect.Success<typeof make>
>()("t3/matter/bots/artifacts/MatterBotArtifactShares") {}

export const layer = Layer.effect(MatterBotArtifactShares, make);
