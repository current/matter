import {
  type MatterT3ImportAvailability,
  type MatterT3ImportResult,
  type MatterT3ImportStatus,
  MatterT3ImportErrorCode,
} from "@t3tools/contracts/matterT3Import";
import { ORCHESTRATION_V2_HANDOFF_BLOCKING_RUN_STATUSES } from "@t3tools/contracts/orchestrationV2";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { isMatterStateDir } from "@t3tools/shared/matterHome";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import * as NodeURL from "node:url";

import {
  parseThreadSegmentFromAttachmentId,
  toSafeThreadAttachmentSegment,
} from "../../attachmentStore.ts";
import * as ServerConfig from "../../config.ts";
import { rebuildMessageSearch } from "../../orchestration-v2/messageSearchIndex.ts";
import {
  BUILD_MIGRATION_HEAD,
  checkMigrationHistory,
  runMigrations,
} from "../../persistence/Migrations.ts";
import {
  EVENT_LOG_PRUNE_MARK,
  EVENT_LOG_PRUNED_THROUGH,
} from "../../persistence/OrchestrationEventStore.ts";

import { scratchFolderRoot } from "../../project/ManagedProjectFolders.ts";
import * as T3ImportSettings from "./t3ImportSettings.ts";

/** Test override for the T3 Code home directory so tests never touch ~/.t3. */
export const MatterT3SourceBaseDir = Context.Reference<string | undefined>(
  "t3/matter/t3Import/SourceBaseDir",
  { defaultValue: () => undefined },
);

// Server logs and the HTTP body carry these; clients word the status themselves.
const REASON_MESSAGES: Readonly<Record<MatterT3ImportErrorCode, string>> = {
  not_found: "No T3 Code data folder was found on this machine.",
  same_install: "Matter is already using this data folder.",
  empty: "The T3 Code data folder has no projects or chats to copy.",
  destination_not_empty: "Matter already has projects or chats of its own.",
  source_running: "T3 Code has chats that are still running.",
  schema_older: "T3 Code has not finished updating its own database.",
  schema_newer: "The T3 Code database is newer than this version of Matter.",
  schema_incompatible: "The T3 Code database does not match any version Matter knows.",
  busy: "An import from T3 Code is already running.",
  unreadable: "The T3 Code database could not be read.",
  failed: "Copying from T3 Code failed.",
};

export class MatterT3ImportError extends Schema.TaggedError<MatterT3ImportError>()(
  "MatterT3ImportError",
  {
    reason: MatterT3ImportErrorCode,
    sourceMigrationHead: Schema.optional(Schema.NullOr(Schema.Number)),
    targetMigrationHead: Schema.optional(Schema.Number),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return REASON_MESSAGES[this.reason];
  }
}

const isMatterT3ImportError = Schema.is(MatterT3ImportError);

export class MatterT3ImportService extends Context.Service<
  MatterT3ImportService,
  {
    readonly inspect: Effect.Effect<MatterT3ImportStatus>;
    readonly importFromT3: Effect.Effect<MatterT3ImportResult, MatterT3ImportError>;
  }
>()("t3/matter/t3Import/MatterT3ImportService") {}

// Explicit allowlist of project and chat tables. Auth, pairing, Connect devices, peer links,
// secrets references, scheduled tasks, webhooks, workflows, outbox, and runtime tables stay out.
// Trigger-maintained count/bucket tables and FTS5 indexes are rebuilt by destination triggers and
// rebuildMessageSearch rather than copied directly.
type TableCopyKind =
  | "projects"
  | "project_id"
  | "events"
  | "thread_id"
  | "provider_sessions"
  | "context_transfers";

interface AllowlistedTable {
  readonly name: string;
  readonly filter: TableCopyKind;
}

const IMPORT_TABLES: ReadonlyArray<AllowlistedTable> = [
  { name: "projection_projects", filter: "projects" },
  { name: "task_folders", filter: "project_id" },
  { name: "orchestration_events", filter: "events" },
  { name: "orchestration_v2_events", filter: "thread_id" },
  { name: "orchestration_v2_projection_threads", filter: "thread_id" },
  { name: "orchestration_v2_projection_runs", filter: "thread_id" },
  { name: "orchestration_v2_projection_run_attempts", filter: "thread_id" },
  { name: "orchestration_v2_projection_nodes", filter: "thread_id" },
  { name: "orchestration_v2_projection_provider_sessions", filter: "provider_sessions" },
  { name: "orchestration_v2_projection_provider_session_bindings", filter: "thread_id" },
  { name: "orchestration_v2_projection_provider_threads", filter: "thread_id" },
  { name: "orchestration_v2_projection_provider_turns", filter: "thread_id" },
  { name: "orchestration_v2_projection_runtime_requests", filter: "thread_id" },
  { name: "orchestration_v2_projection_messages", filter: "thread_id" },
  { name: "orchestration_v2_projection_plans", filter: "thread_id" },
  { name: "orchestration_v2_projection_turn_items", filter: "thread_id" },
  { name: "orchestration_v2_turn_item_positions", filter: "thread_id" },
  { name: "orchestration_v2_projection_checkpoint_scopes", filter: "thread_id" },
  { name: "orchestration_v2_projection_checkpoints", filter: "thread_id" },
  { name: "orchestration_v2_projection_context_handoffs", filter: "thread_id" },
  { name: "orchestration_v2_projection_context_transfers", filter: "context_transfers" },
  { name: "orchestration_v2_projection_subagents", filter: "thread_id" },
  { name: "orchestration_v2_legacy_imports", filter: "thread_id" },
  { name: "projection_thread_pull_requests", filter: "thread_id" },
];

const REQUIRED_SOURCE_TABLES = [
  "projection_projects",
  "orchestration_v2_projection_threads",
  "orchestration_events",
] as const;

const METADATA_TABLE = "orchestration_v2_projection_metadata";
const PRUNE_METADATA_KEYS = [EVENT_LOG_PRUNED_THROUGH, EVENT_LOG_PRUNE_MARK] as const;
const SEQUENCE_TABLES = ["orchestration_events", "orchestration_v2_events"] as const;

type SchemaCheckResult =
  | {
      readonly ok: true;
      readonly migrationHead: number;
      /** Written by an older build: Matter's migrations have to run on a private copy first. */
      readonly needsUpgrade: boolean;
    }
  | {
      readonly ok: false;
      readonly reason: "schema_older" | "schema_newer" | "schema_incompatible" | "source_running";
      readonly sourceMigrationHead: number | null;
    };

type DetectedSource =
  | { readonly kind: "not_found" }
  | { readonly kind: "same_install" }
  | { readonly kind: "legacy_v1" }
  | {
      readonly kind: "v2";
      readonly baseDir: string;
      readonly stateDir: string;
      readonly dbPath: string;
    };

const quoteIdent = (identifier: string) => `"${identifier.replaceAll('"', '""')}"`;

const statusResponse = (
  status: MatterT3ImportAvailability,
  fields?: {
    readonly projectCount?: number;
    readonly chatCount?: number;
    readonly sourceMigrationHead?: number | null;
  },
): MatterT3ImportStatus => ({
  status,
  projectCount: fields?.projectCount ?? 0,
  chatCount: fields?.chatCount ?? 0,
  sourceMigrationHead: fields?.sourceMigrationHead ?? null,
  targetMigrationHead: BUILD_MIGRATION_HEAD,
});

// Visible listed chats match sidebar visibility (settled history included; hidden, deleted,
// subagents, side chats, workflow steps, and delegated threads stay out of the displayed count).
const VISIBLE_CHAT_COUNT_SQL = `
  SELECT COUNT(*) AS count
  FROM src.orchestration_v2_projection_threads AS member
  WHERE member.project_id IN (
      SELECT project_id FROM src.projection_projects WHERE deleted_at IS NULL
    )
    AND member.deleted_at IS NULL
    AND member.archived_at IS NULL
    AND (NOT json_valid(member.payload_json) OR (
      json_extract(member.payload_json, '$.deletedAt') IS NULL
      AND json_extract(member.payload_json, '$.archivedAt') IS NULL
      AND json_extract(member.payload_json, '$.lineage.relationshipToParent') IS NOT 'subagent'
      AND json_extract(member.payload_json, '$.lineage.sideChat') IS NOT 1
      AND json_extract(member.payload_json, '$.lineage.workflowStep') IS NOT 1
      AND json_type(member.payload_json, '$.delegatedFrom') IS NOT 'object'
    ))
`;

const LIVE_RUN_STATUSES = ORCHESTRATION_V2_HANDOFF_BLOCKING_RUN_STATUSES.map(
  (status) => `'${status}'`,
).join(", ");

const checkSource = Effect.fnUntraced(function* (
  sql: SqlClient.SqlClient,
): Effect.fn.Return<SchemaCheckResult, SqlError.SqlError> {
  const tables = yield* sql.unsafe<{ readonly name: string }>(
    `SELECT name FROM src.sqlite_master WHERE type = 'table'`,
  ).unprepared;
  const tableNames = new Set(tables.map((row) => row.name));

  if (!tableNames.has("effect_sql_migrations")) {
    return { ok: false, reason: "schema_older", sourceMigrationHead: 0 };
  }

  const recorded = yield* sql.unsafe<{ readonly id: number; readonly name: string }>(
    `SELECT migration_id AS id, name FROM src.effect_sql_migrations ORDER BY migration_id`,
  ).unprepared;
  const head = recorded.reduce((max, row) => Math.max(max, Number(row.id)), 0);
  if (head > BUILD_MIGRATION_HEAD) {
    return { ok: false, reason: "schema_newer", sourceMigrationHead: head };
  }
  if (REQUIRED_SOURCE_TABLES.some((required) => !tableNames.has(required))) {
    return { ok: false, reason: "schema_older", sourceMigrationHead: head };
  }

  const checked = checkMigrationHistory(
    recorded.map((row) => ({ id: Number(row.id), name: String(row.name) })),
    BUILD_MIGRATION_HEAD,
  );
  if (checked.reason !== undefined || checked.preview) {
    return { ok: false, reason: "schema_incompatible", sourceMigrationHead: head };
  }

  // Chats T3 Code has not yet moved out of its first database format; only it can finish that.
  if (tableNames.has("projection_threads")) {
    const [pending] = yield* sql.unsafe<{ readonly count: number }>(
      `SELECT COUNT(*) AS count
       FROM src.projection_threads AS thread
       WHERE NOT EXISTS (
         SELECT 1
         FROM src.orchestration_events AS event
         WHERE event.application_event_version = 2
           AND event.aggregate_kind = 'thread'
           AND event.stream_id = thread.thread_id
           AND event.event_type = 'thread.created'
       )`,
    ).unprepared;
    if (Number(pending?.count ?? 0) > 0) {
      return { ok: false, reason: "schema_older", sourceMigrationHead: checked.latest };
    }
  }

  // Matter would take a copied live run for one its own restart cut off, and start it again.
  const [live] = yield* sql.unsafe<{ readonly count: number }>(
    `SELECT COUNT(*) AS count
     FROM src.orchestration_v2_projection_runs AS run
     JOIN src.orchestration_v2_projection_threads AS thread USING (thread_id)
     WHERE thread.deleted_at IS NULL AND run.status IN (${LIVE_RUN_STATUSES})`,
  ).unprepared;
  if (Number(live?.count ?? 0) > 0) {
    return { ok: false, reason: "source_running", sourceMigrationHead: checked.latest };
  }

  return {
    ok: true,
    migrationHead: checked.latest,
    needsUpgrade: checked.latest < BUILD_MIGRATION_HEAD,
  };
});

/**
 * How to attach T3 Code's database without changing a byte beside it. SQLite's plain read-only
 * mode still creates or rewrites the `-shm` file, so each state of the files gets the mode that
 * doesn't.
 */
const readOnlySource = Effect.fn("MatterT3Import.readOnlySource")(function* (dbPath: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const uri = (file: string, query: string) => `${NodeURL.pathToFileURL(file).href}?${query}`;
  const exists = (file: string) => fs.exists(file).pipe(Effect.orElseSucceed(() => false));

  const hasWal = yield* exists(`${dbPath}-wal`);
  // T3 Code is open, or was killed: read its write-ahead log through the index it left.
  if (hasWal && (yield* exists(`${dbPath}-shm`))) return uri(dbPath, "mode=ro&readonly_shm=1");
  // Nothing has the database open, or the index would be there.
  if (!hasWal || (yield* fs.stat(`${dbPath}-wal`)).size === 0n) {
    return uri(dbPath, "mode=ro&immutable=1");
  }
  const copyDir = yield* fs.makeTempDirectoryScoped({ prefix: "matter-t3-import-" });
  const copy = path.join(copyDir, "source.sqlite");
  yield* fs.copyFile(dbPath, copy);
  yield* fs.copyFile(`${dbPath}-wal`, `${copy}-wal`);
  return uri(copy, "mode=rw");
});

const attachSource = Effect.fnUntraced(function* (sourceUri: string) {
  const sql = yield* SqlClient.SqlClient;
  yield* Effect.acquireRelease(sql`ATTACH DATABASE ${sourceUri} AS src`, () =>
    sql`DETACH DATABASE src`.pipe(Effect.ignore),
  );
});

const readSourceCounts = Effect.fnUntraced(function* (sql: SqlClient.SqlClient) {
  const [projects] = yield* sql.unsafe<{ readonly count: number }>(
    `SELECT COUNT(*) AS count FROM src.projection_projects WHERE deleted_at IS NULL`,
  ).unprepared;
  const [chats] = yield* sql.unsafe<{ readonly count: number }>(VISIBLE_CHAT_COUNT_SQL).unprepared;
  return {
    projectCount: Number(projects?.count ?? 0),
    chatCount: Number(chats?.count ?? 0),
  };
});

const filterClauseForTable = (filter: TableCopyKind): string => {
  switch (filter) {
    case "projects":
      return "WHERE project_id IN (SELECT project_id FROM copied_projects)";
    case "project_id":
      return "WHERE project_id IN (SELECT project_id FROM copied_projects)";
    case "events":
      return `WHERE (aggregate_kind = 'project' AND stream_id IN (SELECT project_id FROM copied_projects))
        OR (aggregate_kind = 'thread' AND stream_id IN (SELECT thread_id FROM copied_threads))`;
    case "thread_id":
      return "WHERE thread_id IN (SELECT thread_id FROM copied_threads)";
    case "provider_sessions":
      return `WHERE thread_id IN (SELECT thread_id FROM copied_threads)
        OR provider_session_id IN (
          SELECT provider_session_id
          FROM src.orchestration_v2_projection_provider_session_bindings
          WHERE thread_id IN (SELECT thread_id FROM copied_threads)
        )`;
    case "context_transfers":
      return `WHERE source_thread_id IN (SELECT thread_id FROM copied_threads)
        AND target_thread_id IN (SELECT thread_id FROM copied_threads)`;
  }
};

// Runs on a fresh temporary SQLite file so the live database takes no locks meanwhile.
const buildReadOnlySnapshot = Effect.fn("MatterT3Import.buildReadOnlySnapshot")(
  function* (sourceUri: string) {
    const sql = yield* SqlClient.SqlClient;
    yield* attachSource(sourceUri);

    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const schemaCheck = yield* checkSource(sql);
        if (!schemaCheck.ok) {
          return yield* new MatterT3ImportError({
            reason: schemaCheck.reason,
            sourceMigrationHead: schemaCheck.sourceMigrationHead,
            targetMigrationHead: BUILD_MIGRATION_HEAD,
          });
        }

        const counts = yield* readSourceCounts(sql);
        if (counts.projectCount === 0 && counts.chatCount === 0) {
          return yield* new MatterT3ImportError({
            reason: "empty",
            sourceMigrationHead: schemaCheck.migrationHead,
            targetMigrationHead: BUILD_MIGRATION_HEAD,
          });
        }

        const sourceTables = yield* sql<{ readonly name: string; readonly sql: string }>`
            SELECT name, sql FROM src.sqlite_master
            WHERE type = 'table' AND sql IS NOT NULL AND name NOT LIKE 'sqlite_%'
          `;
        const tableSqlByName = new Map(sourceTables.map((row) => [row.name, row.sql]));

        yield* sql`CREATE TEMP TABLE copied_projects (project_id TEXT PRIMARY KEY)`;
        yield* sql`
            INSERT INTO copied_projects (project_id)
            SELECT project_id FROM src.projection_projects WHERE deleted_at IS NULL
          `;

        yield* sql`CREATE TEMP TABLE copied_threads (thread_id TEXT PRIMARY KEY)`;
        yield* sql`
            INSERT OR IGNORE INTO copied_threads (thread_id)
            SELECT thread_id
            FROM src.orchestration_v2_projection_threads
            WHERE deleted_at IS NULL
              AND (NOT json_valid(payload_json) OR json_extract(payload_json, '$.deletedAt') IS NULL)
              AND project_id IN (SELECT project_id FROM copied_projects)
          `;
        // Keep root and family members referenced by copied forks so lineage reads stay valid.
        yield* sql`
            INSERT OR IGNORE INTO copied_threads (thread_id)
            SELECT family.thread_id
            FROM src.orchestration_v2_projection_threads AS family
            WHERE family.project_id IN (SELECT project_id FROM copied_projects)
              AND COALESCE(
                CASE WHEN json_valid(family.payload_json) THEN json_extract(family.payload_json, '$.lineage.rootThreadId') END,
                family.thread_id
              ) IN (
                SELECT COALESCE(
                  CASE WHEN json_valid(member.payload_json) THEN json_extract(member.payload_json, '$.lineage.rootThreadId') END,
                  member.thread_id
                )
                FROM src.orchestration_v2_projection_threads AS member
                WHERE member.thread_id IN (SELECT thread_id FROM copied_threads)
              )
          `;

        for (const table of IMPORT_TABLES) {
          const createSql = tableSqlByName.get(table.name);
          if (createSql === undefined) continue;
          yield* sql.unsafe(createSql).unprepared;
          const quoted = quoteIdent(table.name);
          yield* sql.unsafe(
            `INSERT INTO main.${quoted} SELECT * FROM src.${quoted} ${filterClauseForTable(table.filter)}`,
          ).unprepared;
        }

        const metadataCreateSql = tableSqlByName.get(METADATA_TABLE);
        if (metadataCreateSql !== undefined) {
          yield* sql.unsafe(metadataCreateSql).unprepared;
          yield* sql`
              INSERT INTO main.orchestration_v2_projection_metadata
              SELECT * FROM src.orchestration_v2_projection_metadata
              WHERE projection_name IN ${sql.in(PRUNE_METADATA_KEYS)}
            `;
        }

        // Preserve autoincrement watermarks even when T3 pruned newer event rows.
        yield* sql`CREATE TABLE main.imported_sequences (name TEXT PRIMARY KEY, seq INTEGER NOT NULL)`;
        const hasSequenceTable = yield* sql`
            SELECT 1 FROM src.sqlite_master WHERE type = 'table' AND name = 'sqlite_sequence'
          `;
        if (hasSequenceTable.length > 0) {
          yield* sql`
              INSERT INTO main.imported_sequences (name, seq)
              SELECT name, seq FROM src.sqlite_sequence
              WHERE name IN ${sql.in(SEQUENCE_TABLES)}
            `;
        }

        // Strip guest share links/tokens, limit-recovery auto-resume state, and active PR watches
        // from the snapshot copy so Matter never inherits T3's sharing credentials or background loops.
        yield* sql`
            UPDATE main.orchestration_v2_projection_threads
            SET payload_json = json_remove(payload_json, '$.guestShare', '$.limitRecovery')
            WHERE json_valid(payload_json)
              AND (
                json_extract(payload_json, '$.guestShare') IS NOT NULL
                OR json_extract(payload_json, '$.limitRecovery') IS NOT NULL
              )
          `;
        yield* sql`
            UPDATE main.orchestration_v2_projection_threads
            SET payload_json = json_set(payload_json, '$.pullRequests', json((
              SELECT json_group_array(json_remove(link.value, '$.watch') ORDER BY link.key)
              FROM json_each(payload_json, '$.pullRequests') AS link
            )))
            WHERE json_valid(payload_json)
              AND EXISTS (
                SELECT 1 FROM json_each(payload_json, '$.pullRequests') AS link
                WHERE json_extract(link.value, '$.watch') IS NOT NULL
              )
          `;

        const threadIds = yield* sql<{ readonly id: string }>`
            SELECT thread_id AS id FROM copied_threads
          `;
        return {
          projectCount: counts.projectCount,
          chatCount: counts.chatCount,
          threadIds: threadIds.map((row) => row.id),
        };
      }),
    );
  },
  (effect) =>
    effect.pipe(
      Effect.scoped,
      Effect.mapError((cause) =>
        isMatterT3ImportError(cause)
          ? cause
          : new MatterT3ImportError({
              reason: "unreadable",
              targetMigrationHead: BUILD_MIGRATION_HEAD,
              cause,
            }),
      ),
    ),
);

/** A private copy of T3 Code's database, brought up to Matter's schema. */
const upgradedCopy = Effect.fn("MatterT3Import.upgradedCopy")(function* (
  sourceUri: string,
  copyPath: string,
) {
  yield* Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* attachSource(sourceUri);
    yield* sql`VACUUM src INTO ${copyPath}`;
  }).pipe(Effect.scoped, Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" })));
  yield* runMigrations().pipe(
    Effect.provide(NodeSqliteClient.layer({ filename: copyPath, writerWorker: true })),
  );
  return NodeURL.pathToFileURL(copyPath).href;
});

function isMatterFolder(stateDir: string) {
  try {
    return isMatterStateDir(stateDir);
  } catch {
    // Opening the database says what is wrong with it.
    return false;
  }
}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const serverConfig = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const settings = yield* T3ImportSettings.makeSettingsImport;
  const homeDirectory = yield* HostProcess.HomeDirectory;
  const platform = yield* HostProcess.Platform;
  const sourceBaseDirOverride = yield* MatterT3SourceBaseDir;

  let importInFlight = false;

  const resolveCanonical = (target: string) =>
    fs.realPath(target).pipe(
      Effect.catch(() =>
        fs
          .realPath(path.dirname(target))
          .pipe(Effect.map((dir) => path.join(dir, path.basename(target)))),
      ),
      Effect.orElseSucceed(() => path.resolve(target)),
    );

  const comparablePath = (resolved: string) =>
    platform === "linux" ? resolved : resolved.toLowerCase();

  const fileIdentity = (target: string) =>
    fs.stat(target).pipe(
      Effect.map((info) => Option.map(info.ino, (ino) => `${info.dev}:${ino}`)),
      Effect.orElseSucceed(() => Option.none<string>()),
    );

  const sameLocation = Effect.fnUntraced(function* (left: string, right: string) {
    const [leftResolved, rightResolved, leftId, rightId] = yield* Effect.all([
      resolveCanonical(left),
      resolveCanonical(right),
      fileIdentity(left),
      fileIdentity(right),
    ]);
    if (comparablePath(leftResolved) === comparablePath(rightResolved)) return true;
    return Option.isSome(leftId) && Option.isSome(rightId) && leftId.value === rightId.value;
  });

  const detectSource = Effect.fn("MatterT3Import.detectSource")(
    function* (): Effect.fn.Return<DetectedSource> {
      const sourceBaseDir = path.resolve(sourceBaseDirOverride ?? path.join(homeDirectory, ".t3"));
      const sourceStateDir = path.join(sourceBaseDir, "userdata");
      const sourceDbPath = path.join(sourceStateDir, "statev2.sqlite");
      const legacyDbPath = path.join(sourceStateDir, "state.sqlite");

      if (
        (yield* sameLocation(sourceBaseDir, serverConfig.baseDir)) ||
        (yield* sameLocation(sourceStateDir, serverConfig.stateDir)) ||
        (yield* sameLocation(sourceDbPath, serverConfig.dbPath)) ||
        (yield* sameLocation(sourceDbPath, `${serverConfig.dbPath}-wal`)) ||
        (yield* sameLocation(sourceDbPath, `${serverConfig.dbPath}-shm`))
      ) {
        return { kind: "same_install" };
      }
      // An older Matter install kept in T3 Code's folder is not T3 Code's to import from.
      if (yield* Effect.sync(() => isMatterFolder(sourceStateDir))) {
        return { kind: "not_found" };
      }

      if (yield* fs.exists(sourceDbPath).pipe(Effect.orElseSucceed(() => false))) {
        return {
          kind: "v2",
          baseDir: sourceBaseDir,
          stateDir: sourceStateDir,
          dbPath: sourceDbPath,
        };
      }
      if (yield* fs.exists(legacyDbPath).pipe(Effect.orElseSucceed(() => false))) {
        return { kind: "legacy_v1" };
      }
      return { kind: "not_found" };
    },
  );

  const checkDestinationEmpty = Effect.fnUntraced(function* () {
    const [used] = yield* sql<{ readonly count: number }>`
      SELECT (SELECT COUNT(*) FROM orchestration_v2_projection_threads)
        + (SELECT COUNT(*) FROM projection_projects)
        + (SELECT COUNT(*) FROM orchestration_events) AS count
    `;
    return Number(used?.count ?? 0) > 0 ? ("destination_not_empty" as const) : null;
  });

  const inspect = Effect.gen(function* () {
    const detected = yield* detectSource();
    if (detected.kind === "not_found") return statusResponse("not_found");
    if (detected.kind === "same_install") return statusResponse("same_install");

    const destinationIssue = yield* checkDestinationEmpty().pipe(
      Effect.orElseSucceed(() => "failed" as const),
    );
    if (destinationIssue !== null) return statusResponse("destination_not_empty");
    if (detected.kind === "legacy_v1") return statusResponse("schema_older");

    return yield* Effect.gen(function* () {
      const readerSql = yield* SqlClient.SqlClient;
      yield* attachSource(yield* readOnlySource(detected.dbPath));
      return yield* readerSql.withTransaction(
        Effect.gen(function* () {
          const schemaCheck = yield* checkSource(readerSql);
          if (!schemaCheck.ok) {
            return statusResponse(schemaCheck.reason, {
              sourceMigrationHead: schemaCheck.sourceMigrationHead,
            });
          }
          const counts = yield* readSourceCounts(readerSql);
          return statusResponse(
            counts.projectCount === 0 && counts.chatCount === 0 ? "empty" : "ready",
            { ...counts, sourceMigrationHead: schemaCheck.migrationHead },
          );
        }),
      );
    }).pipe(
      Effect.scoped,
      Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" })),
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.tapCause((cause) => Effect.logWarning("could not read the T3 Code database", cause)),
      Effect.orElseSucceed(() => statusResponse("unreadable")),
    );
  }).pipe(Effect.withSpan("MatterT3Import.inspect"));

  const copyAttachments = Effect.fn("MatterT3Import.copyAttachments")(function* (
    sourceStateDir: string,
    threadIds: ReadonlyArray<string>,
  ) {
    const sourceDir = path.join(sourceStateDir, "attachments");
    if (!(yield* fs.exists(sourceDir))) return;
    const segments = new Set(threadIds.map(toSafeThreadAttachmentSegment));
    yield* fs.makeDirectory(serverConfig.attachmentsDir, { recursive: true });
    yield* Effect.forEach(
      yield* fs.readDirectory(sourceDir),
      Effect.fnUntraced(function* (name) {
        // "<thread>-<uuid>.png", and the text read out of a document beside it.
        const segment = parseThreadSegmentFromAttachmentId(name.slice(0, name.indexOf(".")));
        if (segment === null || !segments.has(segment)) return;
        const target = path.join(serverConfig.attachmentsDir, name);
        if (yield* fs.exists(target)) return;
        // The upload sweep clears a `.part` a crash leaves behind.
        yield* fs.copyFile(path.join(sourceDir, name), `${target}.part`);
        yield* fs.rename(`${target}.part`, target);
      }),
      { concurrency: 8, discard: true },
    );
  });

  const applySnapshot = Effect.fn("MatterT3Import.applySnapshot")(function* (
    snapshotPath: string,
    sourceBaseDir: string,
  ) {
    const snapshotUri = `${NodeURL.pathToFileURL(snapshotPath).href}?mode=ro`;
    const sourceScratchRoot = scratchFolderRoot(sourceBaseDir, path);
    const sourceScratchTarget = yield* fs
      .realPath(sourceScratchRoot)
      .pipe(Effect.orElseSucceed(() => sourceScratchRoot));
    yield* sql`ATTACH DATABASE ${snapshotUri} AS t3_import_src`;

    yield* sql
      .withTransaction(
        Effect.gen(function* () {
          const destinationIssue = yield* checkDestinationEmpty();
          if (destinationIssue !== null) {
            return yield* new MatterT3ImportError({
              reason: destinationIssue,
              targetMigrationHead: BUILD_MIGRATION_HEAD,
            });
          }

          const snapshotTables = new Set(
            (yield* sql<{ readonly name: string }>`
                SELECT name FROM t3_import_src.sqlite_master WHERE type = 'table'
              `).map((row) => row.name),
          );
          const destinationTables = new Set(
            (yield* sql<{ readonly name: string }>`
                SELECT name FROM main.sqlite_master WHERE type = 'table'
              `).map((row) => row.name),
          );

          for (const table of IMPORT_TABLES) {
            if (!snapshotTables.has(table.name) || !destinationTables.has(table.name)) continue;
            const destColumns = new Set(
              (yield* sql<{ readonly name: string }>`
                  SELECT name FROM pragma_table_info(${table.name}, 'main')
                `).map((row) => row.name),
            );
            const sharedColumns = (yield* sql<{ readonly name: string }>`
                SELECT name FROM pragma_table_info(${table.name}, 't3_import_src') ORDER BY cid
              `)
              .map((row) => row.name)
              .filter((name) => destColumns.has(name));
            if (sharedColumns.length === 0) continue;

            const quotedTable = quoteIdent(table.name);
            const columnList = sharedColumns.map(quoteIdent).join(", ");
            yield* sql.unsafe(
              `INSERT INTO main.${quotedTable} (${columnList}) SELECT ${columnList} FROM t3_import_src.${quotedTable}`,
            ).unprepared;
          }

          // New chats without a project belong in Matter's folder. Imported ones stay with their files.
          yield* sql`
            UPDATE projection_projects
            SET workspace_root = ${scratchFolderRoot(serverConfig.baseDir, path)}
            WHERE workspace_root IN ${sql.in([sourceScratchRoot, sourceScratchTarget])}
          `;

          if (snapshotTables.has(METADATA_TABLE) && destinationTables.has(METADATA_TABLE)) {
            yield* sql`
              INSERT OR REPLACE INTO main.orchestration_v2_projection_metadata
                (projection_name, schema_version, last_sequence, updated_at)
              SELECT projection_name, schema_version, last_sequence, updated_at
              FROM t3_import_src.orchestration_v2_projection_metadata
              WHERE projection_name IN ${sql.in(PRUNE_METADATA_KEYS)}
            `;
          }

          if (destinationTables.has(METADATA_TABLE)) {
            yield* sql`
              INSERT INTO main.orchestration_v2_projection_metadata
                (projection_name, schema_version, last_sequence, updated_at)
              VALUES (
                'thread-projections',
                1,
                COALESCE((SELECT MAX(sequence) FROM main.orchestration_events), 0),
                strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
              )
              ON CONFLICT (projection_name) DO UPDATE SET
                last_sequence = excluded.last_sequence,
                updated_at = excluded.updated_at
            `;
          }

          if (snapshotTables.has("imported_sequences")) {
            const hasMainSeq = yield* sql`
              SELECT 1 FROM main.sqlite_master WHERE type = 'table' AND name = 'sqlite_sequence'
            `;
            if (hasMainSeq.length > 0) {
              const importedSeqs = yield* sql<{ readonly name: string; readonly seq: number }>`
                SELECT name, seq FROM t3_import_src.imported_sequences
              `;
              for (const row of importedSeqs) {
                yield* sql`
                  UPDATE main.sqlite_sequence
                  SET seq = MAX(seq, ${Number(row.seq)})
                  WHERE name = ${row.name}
                `;
                yield* sql`
                  INSERT INTO main.sqlite_sequence (name, seq)
                  SELECT ${row.name}, ${Number(row.seq)}
                  WHERE NOT EXISTS (SELECT 1 FROM main.sqlite_sequence WHERE name = ${row.name})
                `;
              }
            }
          }

          yield* rebuildMessageSearch(sql);
        }),
      )
      .pipe(Effect.ensuring(sql`DETACH DATABASE t3_import_src`.pipe(Effect.ignore)));
  });

  const importFromT3 = Effect.gen(function* () {
    if (importInFlight) {
      return yield* new MatterT3ImportError({
        reason: "busy",
        targetMigrationHead: BUILD_MIGRATION_HEAD,
      });
    }
    importInFlight = true;
    return yield* Effect.gen(function* () {
      const status = yield* inspect;
      const detected = yield* detectSource();
      if (status.status !== "ready" || detected.kind !== "v2") {
        return yield* new MatterT3ImportError({
          reason: status.status === "ready" ? "not_found" : status.status,
          sourceMigrationHead: status.sourceMigrationHead,
          targetMigrationHead: BUILD_MIGRATION_HEAD,
        });
      }

      return yield* Effect.gen(function* () {
        yield* fs.makeDirectory(serverConfig.stateDir, { recursive: true });
        const tempDir = yield* fs.makeTempDirectoryScoped({
          directory: serverConfig.stateDir,
          prefix: ".t3-import-",
        });
        const snapshotPath = path.join(tempDir, "snapshot.sqlite");

        let sourceUri = yield* readOnlySource(detected.dbPath);
        const outdated = (status.sourceMigrationHead ?? 0) < BUILD_MIGRATION_HEAD;
        if (outdated) {
          sourceUri = yield* upgradedCopy(sourceUri, path.join(tempDir, "upgraded.sqlite"));
        }
        const snapshot = yield* buildReadOnlySnapshot(sourceUri).pipe(
          Effect.provide(NodeSqliteClient.layer({ filename: snapshotPath, writerWorker: true })),
        );

        // First, so no imported message ever points at a file that isn't there.
        yield* copyAttachments(detected.stateDir, snapshot.threadIds);
        yield* applySnapshot(snapshotPath, detected.baseDir);
        // The chats are in by now, and a settings file Matter can't read is no reason to lose them.
        const settingsCopied = yield* settings.importFrom(detected).pipe(
          Effect.as(true),
          Effect.catchCause((cause) =>
            Effect.logWarning("could not copy the T3 Code settings", cause).pipe(Effect.as(false)),
          ),
        );

        return {
          projectCount: snapshot.projectCount,
          chatCount: snapshot.chatCount,
          settingsCopied,
        } satisfies MatterT3ImportResult;
      }).pipe(
        Effect.scoped,
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
        Effect.mapError((cause) =>
          isMatterT3ImportError(cause)
            ? cause
            : new MatterT3ImportError({
                reason: "failed",
                targetMigrationHead: BUILD_MIGRATION_HEAD,
                cause,
              }),
        ),
      );
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          importInFlight = false;
        }),
      ),
    );
  }).pipe(Effect.withSpan("MatterT3Import.importFromT3"));

  return MatterT3ImportService.of({ inspect, importFromT3 });
});

export const layer = Layer.effect(MatterT3ImportService, make);
