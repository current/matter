import * as Digest from "effect/crypto/Digest";
import * as Publisher from "../../artifacts/ArtifactSharePublisher.ts";
import { artifactCardText } from "../../artifacts/artifactCardText.ts";
import * as Option from "effect/Option";
import * as Addons from "../../../bots/AddonConfigService.ts";
import * as Store from "../MatterBotStore.ts";
import {
  exceedsMatterArtifactLimit,
  MATTER_BOT_MAX_ARTIFACTS,
  MATTER_BOT_MAX_ARTIFACT_VERSIONS,
  type MatterBotArtifact,
  type MatterBotArtifactAccessRequest,
  type MatterBotArtifactCreateRequest,
  type MatterBotArtifactDetail,
  type MatterBotArtifactTurn,
  type MatterBotArtifactOperatorUpdateRequest,
  type MatterBotTrashedArtifact,
} from "@t3tools/contracts/matterBotArtifacts";
import { randomUuidV4 } from "@t3tools/provider-core/server/randomUuid";
import { parseAndValidateMatterUiSpec } from "@t3tools/shared/matterJsonRenderCatalog";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as Database from "../MatterBotDatabase.ts";
import { MatterBotError } from "../MatterBotStore.ts";

const maxHistoryBytes = 64 * 1024 * 1024;
const storage = (cause: unknown) => new MatterBotError({ reason: "storage", cause });

type WriteInput =
  | MatterBotArtifactCreateRequest
  | (MatterBotArtifactOperatorUpdateRequest & { readonly artifactId: string });

type AccessRow = { protectedVersion: number | null; botAccessVersion: number };
function withAccess<T extends AccessRow>({ protectedVersion, ...row }: T) {
  return { ...row, botReadOnly: protectedVersion !== null };
}

// SQLite counts Unicode code points. Read one extra to distinguish an exact fit from a cut.
function turnExcerpt(text: string) {
  const points = Array.from(text);
  if (points.length <= 180) return text;
  const prefix = points.slice(0, 179).join("").trimEnd();
  const line = prefix.lastIndexOf("\n");
  const end = line >= 90 ? prefix.slice(0, line) : prefix.replace(/\s+\S*$/u, "");
  return (end.trimEnd() || prefix) + "…";
}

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
      // Older hosts read every active row. Keep deleted revisions and turns out of those tables.
      yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_artifact_trash (
        id TEXT PRIMARY KEY NOT NULL, bot_id TEXT NOT NULL, kind TEXT NOT NULL,
        version INTEGER NOT NULL, created_at TEXT NOT NULL, history_bytes INTEGER NOT NULL,
        trash_id TEXT UNIQUE NOT NULL, trashed_at TEXT NOT NULL
      )`;
      yield* sql`CREATE INDEX IF NOT EXISTS matter_bot_artifact_trash_by_bot
        ON matter_bot_artifact_trash(bot_id,trashed_at)`;
      yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_trashed_versions (
        artifact_id TEXT NOT NULL REFERENCES matter_bot_artifact_trash(id) ON DELETE CASCADE,
        version INTEGER NOT NULL, title TEXT NOT NULL, content TEXT NOT NULL, updated_at TEXT NOT NULL,
        PRIMARY KEY(artifact_id,version)
      )`;
      yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_trashed_turns (
        artifact_id TEXT NOT NULL REFERENCES matter_bot_artifact_trash(id) ON DELETE CASCADE,
        run_id TEXT NOT NULL, version INTEGER NOT NULL, position INTEGER NOT NULL,
        PRIMARY KEY(artifact_id,run_id)
      )`;
      // A single policy follows the ID through trash and restore, including on downgraded hosts.
      yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_artifact_access (
        artifact_id TEXT PRIMARY KEY NOT NULL, protected_version INTEGER, access_version INTEGER NOT NULL
      )`;
      yield* sql`CREATE TRIGGER IF NOT EXISTS matter_bot_artifact_remove_access
        AFTER DELETE ON matter_bot_artifacts
        WHEN NOT EXISTS (SELECT 1 FROM matter_bot_artifact_trash WHERE id=OLD.id)
        BEGIN DELETE FROM matter_bot_artifact_access WHERE artifact_id=OLD.id; END`;
      yield* sql`CREATE TRIGGER IF NOT EXISTS matter_bot_artifact_purge_access
        AFTER DELETE ON matter_bot_artifact_trash
        WHEN NOT EXISTS (SELECT 1 FROM matter_bot_artifacts WHERE id=OLD.id)
        BEGIN DELETE FROM matter_bot_artifact_access WHERE artifact_id=OLD.id; END`;
      // NULL permits bot edits. Only an operator can advance protected_version with the content.
      // Older servers cannot distinguish the caller, so they must refuse either kind of edit.
      yield* sql`CREATE TRIGGER IF NOT EXISTS matter_bot_artifact_guard_version
        BEFORE UPDATE OF version ON matter_bot_artifacts
        WHEN EXISTS (SELECT 1 FROM matter_bot_artifact_access
          WHERE artifact_id=OLD.id AND protected_version<>NEW.version)
        BEGIN SELECT RAISE(ABORT,'Protected artifact'); END`;
    }),
  );

  yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_artifact_shares (
    artifact_id TEXT PRIMARY KEY NOT NULL, version INTEGER NOT NULL,
    token_hash TEXT UNIQUE NOT NULL, expires_at TEXT NOT NULL, addon_stamp TEXT, follow_latest_hash TEXT,
    FOREIGN KEY(artifact_id, version) REFERENCES matter_bot_artifact_versions(artifact_id, version) ON DELETE CASCADE
  )`;

  const columns = yield* sql<{ name: string }>`PRAGMA table_info(matter_bot_artifact_shares)`;
  if (!columns.some((column) => column.name === "follow_latest_hash")) {
    yield* sql`ALTER TABLE matter_bot_artifact_shares ADD COLUMN follow_latest_hash TEXT`;
  }

  if (!columns.some((column) => column.name === "publish_key")) {
    yield* sql`ALTER TABLE matter_bot_artifact_shares ADD COLUMN publish_key TEXT`;
  }
  if (!columns.some((column) => column.name === "slug")) {
    yield* sql`ALTER TABLE matter_bot_artifact_shares ADD COLUMN slug TEXT`;
  }
  if (!columns.some((column) => column.name === "slug_hash")) {
    yield* sql`ALTER TABLE matter_bot_artifact_shares ADD COLUMN slug_hash TEXT`;
  }
  yield* sql`CREATE INDEX IF NOT EXISTS matter_bot_share_slug ON matter_bot_artifact_shares(slug)`;
  yield* sql`CREATE UNIQUE INDEX IF NOT EXISTS matter_bot_share_slug_unique ON matter_bot_artifact_shares(slug) WHERE slug IS NOT NULL AND slug_hash = token_hash`;
  const publisher = yield* Publisher.optional;
  const digest = Option.getOrUndefined(yield* Effect.serviceOption(Digest.Digest));
  const store = Option.getOrUndefined(yield* Effect.serviceOption(Store.MatterBotStore));
  const addons = Option.getOrUndefined(yield* Effect.serviceOption(Addons.AddonConfigService));
  const activeShare = Effect.fn("MatterBotArtifacts.activeShare")(function* (id: string) {
    const [row] = yield* sql<{
      key: string | null;
      expiresAt: string;
      tokenHash: string;
      stamp: string | null;
    }>`
      SELECT CASE WHEN slug_hash=token_hash AND slug IS NOT NULL THEN 'slug/' || slug WHEN slug IS NULL THEN publish_key END AS key,
        expires_at AS expiresAt, token_hash AS tokenHash, addon_stamp AS stamp
      FROM matter_bot_artifact_shares WHERE artifact_id=${id} AND expires_at>${DateTime.formatIso(yield* DateTime.now)}
        AND (follow_latest_hash IS NULL OR follow_latest_hash=token_hash)
        AND (slug_hash IS NULL OR slug_hash=token_hash)`.pipe(Effect.mapError(storage));
    // A downgraded host can replace the token without clearing the previous remote key.
    if (
      row?.key?.startsWith("bot/") &&
      (!digest ||
        (yield* digest.digestHex(Digest.sha256, Buffer.from(row.key.slice(4)))) !== row.tokenHash)
    )
      return undefined;
    return row;
  });
  const unpublish = Effect.fn("MatterBotArtifacts.unpublish")(function* (id: string) {
    const share = yield* activeShare(id);
    if (share?.key) yield* publisher.unpublish([share.key]);
  });

  const accessFields = sql`p.protected_version AS protectedVersion, COALESCE(p.access_version,0) AS botAccessVersion`;
  const accessJoin = sql`LEFT JOIN matter_bot_artifact_access p ON p.artifact_id=a.id`;
  const fields = sql`${accessFields}, a.id, a.bot_id AS botId, a.kind, a.created_at AS createdAt,
    v.version, v.title, v.updated_at AS updatedAt`;
  const list = Effect.fn("MatterBotArtifacts.list")(function* (botId: string) {
    const rows = yield* sql<
      MatterBotArtifact & AccessRow
    >`SELECT ${fields} FROM matter_bot_artifacts a ${accessJoin}
      JOIN matter_bot_artifact_versions v ON v.artifact_id=a.id AND v.version=a.version
      WHERE a.bot_id=${botId} ORDER BY v.updated_at DESC, a.id`.pipe(Effect.mapError(storage));
    return rows.map(withAccess);
  });
  const listWithTurns = Effect.fn("MatterBotArtifacts.listWithTurns")(function* (botId: string) {
    const items = yield* list(botId);
    if (!items.length) return items;
    // Bound the transcript metadata independently of the library and revision sizes.
    const rows = yield* sql<MatterBotArtifactTurn & Pick<MatterBotArtifact, "id" | "kind">>`
      SELECT a.id, a.kind, t.run_id AS runId, t.version, v.title,
        substr(v.content,1,CASE WHEN a.kind='doc' THEN 181 ELSE 8192 END) AS excerpt
      FROM matter_bot_artifacts a
      JOIN matter_bot_artifact_turns t ON t.artifact_id=a.id
      JOIN matter_bot_artifact_versions v ON v.artifact_id=a.id AND v.version=t.version
      WHERE a.bot_id=${botId} ORDER BY t.rowid DESC LIMIT 256`.pipe(Effect.mapError(storage));
    const byId = new Map<string, MatterBotArtifactTurn[]>();
    for (const { id, kind, ...turn } of rows) {
      const entries = byId.get(id) ?? [];
      const excerpt =
        kind === "doc"
          ? turn.excerpt
          : artifactCardText({ kind, title: turn.title, content: turn.excerpt });
      entries.push({ ...turn, excerpt: turnExcerpt(excerpt) });
      byId.set(id, entries);
    }
    return items.map((item) => (byId.has(item.id) ? { ...item, turns: byId.get(item.id)! } : item));
  });
  const read = Effect.fn("MatterBotArtifacts.read")(function* (
    botId: string,
    id: string,
    version?: number,
  ) {
    const [artifact] = yield* sql<MatterBotArtifactDetail & AccessRow>`SELECT ${fields}, v.content
      FROM matter_bot_artifacts a ${accessJoin} JOIN matter_bot_artifact_versions v
      ON v.artifact_id=a.id AND v.version=COALESCE(${version ?? null},a.version)
      WHERE a.bot_id=${botId} AND a.id=${id}`.pipe(Effect.mapError(storage));
    if (!artifact) return yield* new MatterBotError({ reason: "not_found" });
    return withAccess(artifact);
  });

  const setBotAccess = Effect.fn("MatterBotArtifacts.setBotAccess")(
    function* (botId: string, id: string, input: MatterBotArtifactAccessRequest) {
      const artifact = yield* read(botId, id);
      if (
        artifact.version !== input.expectedVersion ||
        artifact.botAccessVersion !== input.expectedAccessVersion
      ) {
        return yield* new MatterBotError({ reason: "conflict" });
      }
      const { botReadOnly } = input;
      if (artifact.botReadOnly === botReadOnly) return artifact;
      const botAccessVersion = artifact.botAccessVersion + 1;
      yield* sql`INSERT INTO matter_bot_artifact_access(artifact_id,protected_version,access_version)
        VALUES(${id},${botReadOnly ? artifact.version : null},${botAccessVersion})
        ON CONFLICT(artifact_id) DO UPDATE SET protected_version=excluded.protected_version,
          access_version=excluded.access_version`;
      return { ...artifact, botReadOnly, botAccessVersion };
    },
    sql.withTransaction,
    Effect.catchTags({ SqlError: (cause) => Effect.fail(storage(cause)) }),
  );

  const changedOrMissing = Effect.fn("MatterBotArtifacts.changedOrMissing")(function* (
    botId: string,
    id: string,
  ) {
    const [exists] =
      yield* sql`SELECT 1 FROM matter_bot_artifacts WHERE bot_id=${botId} AND id=${id}`;
    return yield* new MatterBotError({ reason: exists ? "conflict" : "not_found" });
  });
  const saveRevision = Effect.fn("MatterBotArtifacts.write")(
    function* (
      botId: string,
      input: WriteInput,
      mode: "bot" | "operator" | "protected-create",
      runId?: string | null,
    ) {
      const { title, content } = input;
      const contentBytes = Buffer.byteLength(content);
      // Reject text the SQLite driver would truncate or replace during UTF-8 conversion.
      if (
        exceedsMatterArtifactLimit(content) ||
        [title, content].some((s) => !s.isWellFormed() || s.includes("\0"))
      ) {
        return yield* new MatterBotError({ reason: "invalid_request" });
      }
      const bytes = contentBytes + Buffer.byteLength(title);
      const updatedAt = DateTime.formatIso(yield* DateTime.now);
      const creating = "kind" in input;
      if (creating && input.kind === "ui") {
        const validated = parseAndValidateMatterUiSpec(content);
        if (!validated.ok) {
          return yield* new MatterBotError({ reason: "invalid_request", cause: validated.error });
        }
      }
      const id = creating ? yield* randomUuidV4 : input.artifactId;
      let access = { botReadOnly: mode === "protected-create", botAccessVersion: 0 };
      if (!creating) {
        const [row] = yield* sql<
          AccessRow & { kind: string }
        >`SELECT ${accessFields}, a.kind FROM matter_bot_artifacts a ${accessJoin}
          WHERE a.bot_id=${botId} AND a.id=${id}`;
        if (!row) return yield* new MatterBotError({ reason: "not_found" });
        if (row.kind === "ui") {
          const validated = parseAndValidateMatterUiSpec(content);
          if (!validated.ok) {
            return yield* new MatterBotError({ reason: "invalid_request", cause: validated.error });
          }
        }
        access = withAccess(row);
        if (
          mode === "operator" &&
          input.expectedAccessVersion !== undefined &&
          input.expectedAccessVersion !== access.botAccessVersion
        ) {
          return yield* new MatterBotError({ reason: "conflict" });
        }
        if (access.botReadOnly) {
          if (mode !== "operator") return yield* new MatterBotError({ reason: "forbidden" });
          yield* sql`UPDATE matter_bot_artifact_access SET protected_version=${input.expectedVersion + 1}
            WHERE artifact_id=${id}`;
        }
      } else if (access.botReadOnly) {
        yield* sql`INSERT INTO matter_bot_artifact_access(artifact_id,protected_version,access_version)
          VALUES(${id},1,0)`;
      }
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
        SELECT COUNT(*) AS count, SUM(history_bytes) AS bytes FROM (
          SELECT history_bytes FROM matter_bot_artifacts WHERE bot_id=${botId}
          UNION ALL
          SELECT history_bytes FROM matter_bot_artifact_trash WHERE bot_id=${botId}
        )`;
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
      return { id, botId, ...head, title, updatedAt, ...access };
    },
    sql.withTransaction,
    Effect.catchTags({ SqlError: (cause) => Effect.fail(storage(cause)) }),
  );

  const refreshShare = Effect.fn("MatterBotArtifacts.refreshShare")(function* (
    artifact: MatterBotArtifactDetail,
  ) {
    const share = yield* activeShare(artifact.id);
    if (!share) return false;
    if (store && addons) {
      const state = yield* addons.getEnablement("matter-bots").pipe(Effect.mapError(storage));
      if (!state.enabled) return false;
      const { lastRestore } = yield* store.get(artifact.botId);
      const stamp = lastRestore
        ? `${state.updatedAt ?? ""}/${lastRestore.archivedAt}`
        : state.updatedAt;
      if (stamp !== share.stamp) return false;
    }
    if (share.key) {
      const isUp = yield* Publisher.republish(publisher, {
        keys: [share.key],
        revision: { ...artifact, followLatest: true },
        expiresAt: share.expiresAt,
      });
      if (!isUp) {
        yield* sql`DELETE FROM matter_bot_artifact_shares
          WHERE artifact_id=${artifact.id} AND token_hash=${share.tokenHash}`.pipe(
          Effect.mapError(storage),
        );
        return false;
      }
    }
    yield* sql`UPDATE matter_bot_artifact_shares SET version=${artifact.version},follow_latest_hash=token_hash
      WHERE artifact_id=${artifact.id} AND token_hash=${share.tokenHash}`.pipe(
      Effect.mapError(storage),
    );
    return true;
  });

  const save = Effect.fn("MatterBotArtifacts.save")(function* (
    botId: string,
    input: WriteInput,
    mode: "bot" | "operator" | "protected-create",
    runId?: string | null,
  ) {
    const artifact = yield* saveRevision(botId, input, mode, runId);
    if ("artifactId" in input) {
      yield* refreshShare({ ...artifact, content: input.content }).pipe(
        Effect.catch(() => Effect.logWarning("Failed to refresh a shared bot artifact")),
      );
    }
    return artifact;
  }, publisher.serialize);

  const write = (botId: string, input: WriteInput, runId?: string | null) =>
    save(botId, input, "bot", runId);
  const writeAsOperator = (botId: string, input: WriteInput) => save(botId, input, "operator");
  const createProtected = (botId: string, input: MatterBotArtifactCreateRequest) =>
    save(botId, input, "protected-create");

  const beforeDelete = Effect.fn("MatterBotArtifacts.beforeDelete")(function* (
    botId: string,
    id: string,
    expectedVersion: number,
  ) {
    const [row] =
      yield* sql`SELECT 1 FROM matter_bot_artifacts WHERE bot_id=${botId} AND id=${id} AND version=${expectedVersion}`;
    if (!row) return yield* changedOrMissing(botId, id);
    yield* unpublish(id);
  });
  const remove = Effect.fn("MatterBotArtifacts.remove")(
    function* (botId: string, id: string, expectedVersion: number) {
      yield* beforeDelete(botId, id, expectedVersion);
      const [deleted] = yield* sql`DELETE FROM matter_bot_artifacts
        WHERE bot_id=${botId} AND id=${id} AND version=${expectedVersion} RETURNING id`;
      if (!deleted) return yield* changedOrMissing(botId, id);
    },
    publisher.serialize,
    Effect.catchTags({ SqlError: (cause) => Effect.fail(storage(cause)) }),
  );

  const listTrash = Effect.fn("MatterBotArtifacts.listTrash")(function* (botId: string) {
    const rows = yield* sql<MatterBotTrashedArtifact & AccessRow>`
      SELECT ${fields}, a.trash_id AS trashId, a.trashed_at AS trashedAt
      FROM matter_bot_artifact_trash a ${accessJoin}
      JOIN matter_bot_trashed_versions v ON v.artifact_id=a.id AND v.version=a.version
      WHERE a.bot_id=${botId} ORDER BY a.trashed_at DESC, a.rowid DESC`.pipe(
      Effect.mapError(storage),
    );
    return rows.map(withAccess);
  });

  const trash = Effect.fn("MatterBotArtifacts.trash")(
    function* (botId: string, id: string, expectedVersion: number) {
      yield* beforeDelete(botId, id, expectedVersion);
      yield* sql.withTransaction(
        Effect.gen(function* () {
          const trashId = yield* randomUuidV4;
          const trashedAt = DateTime.formatIso(yield* DateTime.now);
          const [saved] = yield* sql`INSERT INTO matter_bot_artifact_trash
          (id,bot_id,kind,version,created_at,history_bytes,trash_id,trashed_at)
        SELECT id,bot_id,kind,version,created_at,history_bytes,${trashId},${trashedAt}
        FROM matter_bot_artifacts WHERE bot_id=${botId} AND id=${id} AND version=${expectedVersion}
        RETURNING id`;
          if (!saved) return yield* changedOrMissing(botId, id);
          yield* sql`INSERT INTO matter_bot_trashed_versions(artifact_id,version,title,content,updated_at)
        SELECT artifact_id,version,title,content,updated_at FROM matter_bot_artifact_versions
        WHERE artifact_id=${id}`;
          yield* sql`INSERT INTO matter_bot_trashed_turns(artifact_id,run_id,version,position)
        SELECT artifact_id,run_id,version,rowid FROM matter_bot_artifact_turns WHERE artifact_id=${id}`;
          // Cascading through the active revisions revokes both fixed and following links.
          yield* sql`DELETE FROM matter_bot_artifacts WHERE bot_id=${botId} AND id=${id}`;
        }),
      );
    },
    publisher.serialize,
    Effect.catchTags({ SqlError: (cause) => Effect.fail(storage(cause)) }),
  );

  const purge = Effect.fn("MatterBotArtifacts.purge")(function* (
    botId: string,
    id: string,
    trashId: string,
  ) {
    const [deleted] = yield* sql`DELETE FROM matter_bot_artifact_trash
      WHERE bot_id=${botId} AND id=${id} AND trash_id=${trashId} RETURNING id`.pipe(
      Effect.mapError(storage),
    );
    if (!deleted) return yield* new MatterBotError({ reason: "not_found" });
  });

  const restore = Effect.fn("MatterBotArtifacts.restore")(
    function* (botId: string, id: string, trashId: string) {
      const [restored] =
        yield* sql`INSERT INTO matter_bot_artifacts(id,bot_id,kind,version,created_at,history_bytes)
        SELECT id,bot_id,kind,version,created_at,history_bytes FROM matter_bot_artifact_trash
        WHERE bot_id=${botId} AND id=${id} AND trash_id=${trashId} RETURNING id`;
      if (!restored) return yield* new MatterBotError({ reason: "not_found" });
      yield* sql`INSERT INTO matter_bot_artifact_versions(artifact_id,version,title,content,updated_at)
        SELECT artifact_id,version,title,content,updated_at FROM matter_bot_trashed_versions
        WHERE artifact_id=${id}`;
      // Keep the transcript order where possible. SQLite may have reused a deleted rowid.
      yield* sql`INSERT INTO matter_bot_artifact_turns(rowid,artifact_id,run_id,version)
        SELECT CASE WHEN live.rowid IS NULL THEN t.position END, t.artifact_id,t.run_id,t.version
        FROM matter_bot_trashed_turns t LEFT JOIN matter_bot_artifact_turns live ON live.rowid=t.position
        WHERE t.artifact_id=${id} ORDER BY live.rowid IS NOT NULL, t.position`;
      const [artifact] = yield* sql<
        MatterBotArtifact & AccessRow
      >`SELECT ${fields} FROM matter_bot_artifacts a ${accessJoin}
        JOIN matter_bot_artifact_versions v ON v.artifact_id=a.id AND v.version=a.version
        WHERE a.bot_id=${botId} AND a.id=${id}`;
      if (!artifact) return yield* new MatterBotError({ reason: "not_found" });
      yield* purge(botId, id, trashId);
      return withAccess(artifact);
    },
    sql.withTransaction,
    Effect.catchTags({ SqlError: (cause) => Effect.fail(storage(cause)) }),
  );

  return {
    list,
    activeShare,
    refreshShare,
    unpublish,
    listWithTurns,
    read,
    write,
    writeAsOperator,
    createProtected,
    setBotAccess,
    remove,
    listTrash,
    trash,
    restore,
    purge,
  };
});

export class MatterBotArtifacts extends Context.Service<
  MatterBotArtifacts,
  Effect.Success<typeof make>
>()("t3/matter/bots/artifacts/MatterBotArtifacts") {}

export const layer = Layer.effect(MatterBotArtifacts, make).pipe(Layer.provide(Database.layer));
