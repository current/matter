import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, expect, it } from "@effect/vitest";
import { AuthSessionId } from "@t3tools/contracts/baseSchemas";
import {
  MATTER_T3_IMPORT_PATH,
  MatterT3ImportResult,
  MatterT3ImportStatus,
} from "@t3tools/contracts/matterT3Import";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as HttpRouter from "effect/http/HttpRouter";

import * as Auth from "../../auth/EnvironmentAuth.ts";
import * as ServerConfig from "../../config.ts";
import { BUILD_MIGRATION_HEAD, runMigrations } from "../../persistence/Migrations.ts";
import * as Sqlite from "../../persistence/Sqlite.ts";
import * as Keybindings from "../../keybindings.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as MatterT3ImportService from "./MatterT3ImportService.ts";
import { layerMatterT3Import } from "./matterT3ImportHttp.ts";

const decodeStatus = Schema.decodeUnknownEffect(MatterT3ImportStatus);
const decodeResult = Schema.decodeUnknownEffect(MatterT3ImportResult);

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const ATTACHMENT = "thread-main-00000000-0000-4000-8000-000000000001.png";
const OTHER_ATTACHMENT = "thread-deleted-00000000-0000-4000-8000-000000000002.png";

/** Every file under T3 Code's folder with its bytes, so a test can prove an import changed none. */
const readTree = Effect.fn("readTree")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const files: Record<string, string> = {};
  for (const name of (yield* fs.readDirectory(root, { recursive: true })).toSorted()) {
    const file = path.join(root, name);
    if ((yield* fs.stat(file)).type !== "File") continue;
    files[name] = Buffer.from(yield* fs.readFile(file)).toString("base64");
  }
  return files;
});

const withDb = <A, E, R>(filename: string, effect: Effect.Effect<A, E, R | SqlClient.SqlClient>) =>
  effect.pipe(Effect.provide(NodeSqliteClient.layer({ filename })));

const createT3SourceFixture = Effect.fn("createT3SourceFixture")(function* (options?: {
  readonly toMigrationInclusive?: number;
  readonly empty?: boolean;
  readonly keepWalUncheckpointed?: boolean;
  readonly extraMigrationId?: number;
  readonly extraMigrationInWalOnly?: boolean;
  readonly divergedMigration?: boolean;
  readonly pendingLegacyThread?: boolean;
  readonly runningChat?: boolean;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const homeDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-import-home-" });
  const t3Home = path.join(homeDir, ".t3");
  const stateDir = path.join(t3Home, "userdata");
  const dbPath = path.join(stateDir, "statev2.sqlite");
  yield* fs.makeDirectory(path.join(stateDir, "secrets"), { recursive: true });

  // Place sensitive sidecar files next to T3's database that must never be copied.
  yield* fs.writeFileString(path.join(stateDir, "secrets", "openai-api-key"), "sk-test-secret");
  yield* fs.writeFileString(path.join(stateDir, "environment-id"), "t3-source-env-id");
  yield* fs.writeFileString(path.join(stateDir, "anonymous-id"), "t3-source-anon-id");
  yield* fs.writeFileString(
    path.join(stateDir, "settings.json"),
    encodeJson({
      worktreesDirectory: "/work/shared-worktrees",
      guestSharingEnabled: true,
      branchNamePrefix: "me",
      threadTitleInstructions: "Short titles",
      providerInstances: {
        claude_work: {
          driver: "claudeAgent",
          config: { homePath: "~/.claude-work" },
          environment: [
            { name: "REGION", value: "eu", sensitive: false },
            { name: "API_KEY", value: "", sensitive: true, valueRedacted: true },
          ],
        },
        codex_in_t3: { driver: "codex", config: { homePath: "~/.t3/codex-work" } },
      },
    }),
  );
  yield* fs.makeDirectory(path.join(stateDir, "attachments"));
  for (const name of [ATTACHMENT, `${ATTACHMENT}.txt`, OTHER_ATTACHMENT]) {
    yield* fs.writeFileString(path.join(stateDir, "attachments", name), name);
  }

  const seed = Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`PRAGMA journal_mode = WAL`;
    yield* runMigrations({ toMigrationInclusive: options?.toMigrationInclusive });

    if (options?.divergedMigration) {
      yield* sql`
        UPDATE effect_sql_migrations
        SET name = 'DivergedUpstreamStep'
        WHERE migration_id = ${BUILD_MIGRATION_HEAD}
      `;
    }

    if (options?.extraMigrationId !== undefined && !options.extraMigrationInWalOnly) {
      yield* sql`
        INSERT INTO effect_sql_migrations (migration_id, name)
        VALUES (${options.extraMigrationId}, 'FutureT3Schema')
      `;
    }

    if (!options?.empty) {
      yield* sql`
        INSERT INTO projection_projects
          (project_id, title, workspace_root, scripts_json, created_at, updated_at, deleted_at)
        VALUES
          ('proj-alpha', 'Alpha', '/tmp/alpha', '[]', '2026-08-01', '2026-08-02', NULL),
          ('proj-beta', 'Beta', ${path.join(t3Home, "scratch")}, '[]', '2026-08-01', '2026-08-03', NULL),
          ('proj-deleted', 'Deleted', '/tmp/deleted', '[]', '2026-08-01', '2026-08-04', '2026-08-04')
      `;

      const threadWithSensitiveFields = JSON.stringify({
        guestShare: {
          id: "share-1",
          tokenHash: "secret-hash",
          url: "https://share.t3.codes/secret",
        },
        limitRecovery: { autoResume: true },
        pullRequests: [
          {
            host: "github.com",
            repository: "owner/repo",
            number: 42,
            url: "https://github.com/owner/repo/pull/42",
            source: "agent",
            linkedAt: "2026-08-01T00:00:00.000Z",
            snapshot: null,
            stack: null,
            watch: { startedAt: "2026-08-01T00:00:00.000Z" },
          },
        ],
      });
      const subagentPayload = JSON.stringify({
        lineage: {
          parentThreadId: "thread-main",
          relationshipToParent: "subagent",
          rootThreadId: "thread-main",
        },
      });
      const settledPayload = JSON.stringify({ settledAt: "2026-08-02T00:00:00.000Z" });

      const threadRows = [
        ["thread-main", "proj-alpha", "Main chat", null, null, threadWithSensitiveFields],
        ["thread-settled", "proj-beta", "Settled chat", null, null, settledPayload],
        ["thread-subagent", "proj-alpha", "Subagent", null, null, subagentPayload],
        [
          "thread-hidden",
          "proj-alpha",
          "Hidden chat",
          "2026-08-02",
          null,
          '{"archivedAt":"2026-08-02"}',
        ],
        [
          "thread-deleted",
          "proj-alpha",
          "Deleted chat",
          null,
          "2026-08-02",
          '{"deletedAt":"2026-08-02"}',
        ],
        ["thread-on-deleted-proj", "proj-deleted", "Orphan", null, null, "{}"],
      ] as const;

      for (const [id, projectId, title, archivedAt, deletedAt, payload] of threadRows) {
        yield* sql`
          INSERT INTO orchestration_v2_projection_threads
            (thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
             created_at, updated_at, archived_at, deleted_at, payload_json)
          VALUES
            (${id}, ${projectId}, ${title}, 'codex', 'full-access', 'default',
             '2026-08-01', '2026-08-02', ${archivedAt}, ${deletedAt}, ${payload})
        `;
        yield* sql`
          INSERT INTO orchestration_v2_projection_runs
            (run_id, thread_id, ordinal, provider, status, requested_at, completed_at, payload_json)
          VALUES
            (${`run-${id}`}, ${id}, 1, 'codex', 'completed', '2026-08-01', '2026-08-01', '{}')
        `;
        yield* sql`
          INSERT INTO orchestration_events
            (event_id, aggregate_kind, stream_id, stream_version, event_type, occurred_at,
             actor_kind, payload_json, metadata_json, application_event_version)
          VALUES
            (${`ev-${id}`}, 'thread', ${id}, 0, 'thread.created', '2026-08-01',
             'user', '{}', '{}', 2)
        `;
      }

      yield* sql`
        INSERT INTO orchestration_events
          (event_id, aggregate_kind, stream_id, stream_version, event_type, occurred_at,
           actor_kind, payload_json, metadata_json, application_event_version)
        VALUES
          ('ev-proj-alpha', 'project', 'proj-alpha', 0, 'project.created', '2026-08-01', 'client', '{}', '{}', 2),
          ('ev-proj-deleted', 'project', 'proj-deleted', 0, 'project.created', '2026-08-01', 'client', '{}', '{}', 2)
      `;

      yield* sql`
        INSERT INTO orchestration_v2_projection_messages
          (message_id, thread_id, run_id, role, streaming, created_at, updated_at, payload_json)
        VALUES
          ('msg-1', 'thread-main', 'run-thread-main', 'user', 0, '2026-08-01', '2026-08-01',
           '{"text":"hello imported unicorn"}')
      `;
      yield* sql`
        INSERT INTO orchestration_v2_projection_turn_items
          (turn_item_id, thread_id, run_id, ordinal, type, status, updated_at, payload_json)
        VALUES
          ('item-1', 'thread-main', 'run-thread-main', 1, 'user_message', 'completed', '2026-08-01',
           '{"messageId":"msg-1","text":"hello imported unicorn"}'),
          ('item-2', 'thread-main', 'run-thread-main', 2, 'assistant_message', 'completed', '2026-08-01',
           '{"text":"reply text"}')
      `;

      // Sensitive / identity / pairing / automation / outbox rows that MUST NEVER be copied.
      yield* sql`
        INSERT INTO auth_sessions (session_id, subject, scopes, method, issued_at, expires_at)
        VALUES ('t3-session-1', 't3-user', '["orchestration:read"]', 'pairing', '2026-08-01', '2027-08-01')
      `;
      yield* sql`
        INSERT INTO auth_pairing_links (id, credential, method, subject, scopes, created_at, expires_at)
        VALUES ('t3-pair-1', 'pair-secret', 'pairing', 't3-user', '["orchestration:read"]', '2026-08-01', '2027-08-01')
      `;
      yield* sql`
        INSERT INTO auth_connect_devices (proof_key_thumbprint, client_json, approved_at)
        VALUES ('thumbprint-t3', '{}', '2026-08-01')
      `;
      yield* sql`
        INSERT INTO peer_environment_links
          (environment_id, secret_name, label, urls_json, access, linked_at, expires_at)
        VALUES ('t3-peer-1', 'peer-secret', 'Peer', '["https://peer.example"]', 'auto', '2026-08-01', '2027-08-01')
      `;
      yield* sql`
        INSERT INTO scheduled_tasks
          (task_id, title, prompt, enabled, schedule_json, project_id, workspace_strategy_json,
           model_selection_json, runtime_mode, interaction_mode, created_by, creation_source,
           created_at, updated_at, last_run_status, run_count)
        VALUES
          ('t3-task-1', 'Daily', 'Run', 1, '{}', 'proj-alpha', '{}', '{}',
           'full-access', 'default', 'user', 'user', '2026-08-01', '2026-08-01', 'never', 0)
      `;
      yield* sql`
        INSERT INTO orchestration_v2_effect_outbox
          (effect_id, command_id, thread_id, effect_type, payload_json, status, attempt_count,
           available_at, created_at, updated_at)
        VALUES
          ('eff-1', 'cmd-1', 'thread-main', 'provider.start', '{}', 'pending', 0,
           '2026-08-01', '2026-08-01', '2026-08-01')
      `;

      if (options?.runningChat) {
        yield* sql`
          UPDATE orchestration_v2_projection_runs SET status = 'running'
          WHERE run_id = 'run-thread-settled'
        `;
      }

      if (options?.pendingLegacyThread) {
        yield* sql`
          INSERT INTO projection_threads
            (thread_id, project_id, title, model_selection_json, runtime_mode, created_at, updated_at)
          VALUES
            ('legacy-unimported', 'proj-alpha', 'Legacy', '{"instanceId":"codex","model":"gpt-5"}',
             'full-access', '2026-08-01', '2026-08-01')
        `;
      }
    }
  });

  if (options?.extraMigrationInWalOnly && options.extraMigrationId !== undefined) {
    // Capture main + wal before closing checkpoints the WAL (same pattern as Sqlite.test.ts).
    const { main, wal } = yield* withDb(
      dbPath,
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const mainBytes = yield* fs.readFile(dbPath);
        yield* sql`
          INSERT INTO effect_sql_migrations (migration_id, name)
          VALUES (${options.extraMigrationId}, 'FutureInWal')
        `;
        return { main: mainBytes, wal: yield* fs.readFile(`${dbPath}-wal`) };
      }),
    );
    yield* fs.writeFile(dbPath, main);
    yield* fs.writeFile(`${dbPath}-wal`, wal);
    yield* fs.remove(`${dbPath}-shm`).pipe(Effect.ignore);
  } else if (options?.keepWalUncheckpointed) {
    const { main, wal } = yield* withDb(
      dbPath,
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const mainBytes = yield* fs.readFile(dbPath);
        yield* sql`
          INSERT INTO projection_projects
            (project_id, title, workspace_root, scripts_json, created_at, updated_at, deleted_at)
          VALUES
            ('proj-wal', 'WalProject', '/tmp/wal', '[]', '2026-08-01', '2026-08-05', NULL)
        `;
        return { main: mainBytes, wal: yield* fs.readFile(`${dbPath}-wal`) };
      }),
    );
    yield* fs.writeFile(dbPath, main);
    yield* fs.writeFile(`${dbPath}-wal`, wal);
    yield* fs.remove(`${dbPath}-shm`).pipe(Effect.ignore);
  } else {
    yield* withDb(dbPath, seed);
  }

  return { homeDir, t3Home, stateDir, dbPath };
});

const layerSettings = Layer.mergeAll(
  ServerSettings.layerTest({ branchNamePrefix: "mine" }),
  Keybindings.layer,
);

const makeMatterTestLayer = (homeDir: string, sourceBaseDir?: string) => {
  const serverConfigLayer = ServerConfig.layerTest(process.cwd(), { prefix: "matter-dest-" });
  const sqliteLayer = Sqlite.layerConfig.pipe(Layer.provide(serverConfigLayer));
  const baseDeps = Layer.mergeAll(
    serverConfigLayer,
    sqliteLayer,
    layerSettings.pipe(Layer.provide(serverConfigLayer)),
    Layer.succeed(HostProcess.HomeDirectory, homeDir),
    Layer.succeed(HostProcess.Platform, "linux"),
    Layer.succeed(MatterT3ImportService.MatterT3SourceBaseDir, sourceBaseDir),
  );
  return MatterT3ImportService.layer.pipe(Layer.provideMerge(baseDeps));
};

it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))("MatterT3ImportService", (it) => {
  it.effect(
    "detects T3 Code, reports visible project/chat counts, copies from a read-only snapshot, and excludes secrets, sign-ins, pairing, and identity",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const source = yield* createT3SourceFixture({ keepWalUncheckpointed: true });
        const before = yield* readTree(source.t3Home);

        yield* Effect.gen(function* () {
          const service = yield* MatterT3ImportService.MatterT3ImportService;
          const sql = yield* SqlClient.SqlClient;
          const destConfig = yield* ServerConfig.ServerConfig;

          // Seed Matter's own session & identity so we prove import preserves them untouched.
          yield* sql`
            INSERT INTO auth_sessions (session_id, subject, scopes, method, issued_at, expires_at)
            VALUES ('matter-session-1', 'matter-owner', '["orchestration:operate"]', 'desktop-bootstrap',
                    '2026-08-01', '2027-08-01')
          `;
          yield* fs.writeFileString(destConfig.environmentIdPath, "matter-own-env-id");

          const status = yield* service.inspect;
          assert.equal(status.status, "ready");
          // Alpha, Beta, plus WalProject committed only in the WAL (Deleted excluded).
          assert.equal(status.projectCount, 3);
          // thread-main + thread-settled (subagent, hidden, deleted, orphan excluded from display count).
          assert.equal(status.chatCount, 2);
          assert.equal(status.sourceMigrationHead, BUILD_MIGRATION_HEAD);
          assert.equal(status.targetMigrationHead, BUILD_MIGRATION_HEAD);

          const imported = yield* service.importFromT3;
          assert.equal(imported.projectCount, 3);
          assert.equal(imported.chatCount, 2);
          assert.equal(imported.settingsCopied, true);

          // Projects and chats arrived.
          const projects = yield* sql<{
            readonly project_id: string;
            readonly workspace_root: string;
          }>`
            SELECT project_id, workspace_root FROM projection_projects ORDER BY project_id
          `;
          assert.deepStrictEqual(
            projects.map((r) => r.project_id),
            ["proj-alpha", "proj-beta", "proj-wal"],
          );
          // Chats without a project start in Matter's own folder from here on.
          assert.equal(
            projects.find((r) => r.project_id === "proj-beta")?.workspace_root,
            path.join(destConfig.baseDir, "scratch"),
          );

          const threads = yield* sql<{ readonly thread_id: string }>`
            SELECT thread_id FROM orchestration_v2_projection_threads ORDER BY thread_id
          `;
          assert.deepStrictEqual(
            threads.map((r) => r.thread_id),
            ["thread-hidden", "thread-main", "thread-settled", "thread-subagent"],
          );

          // Trigger-maintained counts and FTS5 message search are populated.
          const [threadCount] = yield* sql<{ readonly item_count: number }>`
            SELECT item_count FROM orchestration_v2_projection_thread_item_counts
            WHERE thread_id = 'thread-main'
          `;
          assert.equal(threadCount?.item_count, 2);

          const searchHits = yield* sql<{ readonly message_id: string }>`
            SELECT m.message_id
            FROM orchestration_v2_message_search AS s
            JOIN orchestration_v2_projection_messages AS m ON m.rowid = s.rowid
            WHERE orchestration_v2_message_search MATCH 'unicorn'
          `;
          assert.deepStrictEqual(
            searchHits.map((r) => r.message_id),
            ["msg-1"],
          );

          // Sensitive fields stripped from copied threads.
          const [mainThread] = yield* sql<{ readonly payload_json: string }>`
            SELECT payload_json FROM orchestration_v2_projection_threads WHERE thread_id = 'thread-main'
          `;
          const parsedMain = JSON.parse(mainThread!.payload_json) as {
            guestShare?: unknown;
            limitRecovery?: unknown;
            pullRequests?: Array<{ watch?: unknown; number: number }>;
          };
          assert.equal(parsedMain.guestShare, undefined);
          assert.equal(parsedMain.limitRecovery, undefined);
          assert.equal(parsedMain.pullRequests?.[0]?.number, 42);
          assert.equal(parsedMain.pullRequests?.[0]?.watch, undefined);

          // Auth, pairing, Connect, peer links, scheduled tasks, outbox were NEVER copied.
          const sessions = yield* sql<{ readonly session_id: string }>`
            SELECT session_id FROM auth_sessions
          `;
          assert.deepStrictEqual(
            sessions.map((r) => r.session_id),
            ["matter-session-1"],
          );
          const [pairCount] = yield* sql<{
            readonly c: number;
          }>`SELECT COUNT(*) AS c FROM auth_pairing_links`;
          const [deviceCount] = yield* sql<{
            readonly c: number;
          }>`SELECT COUNT(*) AS c FROM auth_connect_devices`;
          const [peerCount] = yield* sql<{
            readonly c: number;
          }>`SELECT COUNT(*) AS c FROM peer_environment_links`;
          const [taskCount] = yield* sql<{
            readonly c: number;
          }>`SELECT COUNT(*) AS c FROM scheduled_tasks`;
          const [outboxCount] = yield* sql<{
            readonly c: number;
          }>`SELECT COUNT(*) AS c FROM orchestration_v2_effect_outbox`;
          assert.equal(pairCount?.c, 0);
          assert.equal(deviceCount?.c, 0);
          assert.equal(peerCount?.c, 0);
          assert.equal(taskCount?.c, 0);
          assert.equal(outboxCount?.c, 0);

          assert.deepEqual((yield* fs.readDirectory(destConfig.attachmentsDir)).toSorted(), [
            ATTACHMENT,
            `${ATTACHMENT}.txt`,
          ]);

          // Preferences and accounts carry over; saved keys, exposure and shared folders do not.
          const settings = yield* (yield* ServerSettings.ServerSettingsService).getSettings;
          assert.equal(settings.threadTitleInstructions, "Short titles");
          // Changed in Matter before the import, so Matter's stays.
          assert.equal(settings.branchNamePrefix, "mine");
          assert.equal(settings.worktreesDirectory, "");
          assert.equal(settings.guestSharingEnabled, false);
          assert.deepEqual(settings.providerInstances as Record<string, unknown>, {
            claude_work: {
              driver: "claudeAgent",
              config: { homePath: "~/.claude-work" },
              environment: [{ name: "REGION", value: "eu", sensitive: false }],
            },
          });

          // Sidecar secrets and server identity stayed untouched.
          assert.equal(yield* fs.readFileString(destConfig.environmentIdPath), "matter-own-env-id");
          assert.equal(yield* fs.exists(path.join(destConfig.secretsDir, "openai-api-key")), false);

          // Second inspect/import refuses because Matter now has chats.
          const afterStatus = yield* service.inspect;
          assert.equal(afterStatus.status, "destination_not_empty");
          const retryError = yield* service.importFromT3.pipe(Effect.flip);
          assert.equal(retryError.reason, "destination_not_empty");
        }).pipe(Effect.provide(makeMatterTestLayer(source.homeDir)));

        // Nothing in T3 Code's folder was written, checkpointed or added.
        assert.deepEqual(yield* readTree(source.t3Home), before);
      }).pipe(Effect.scoped),
  );

  it.effect("reports not_found when no T3 Code folder exists", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const emptyHome = yield* fs.makeTempDirectoryScoped({ prefix: "t3-import-empty-home-" });

      yield* Effect.gen(function* () {
        const service = yield* MatterT3ImportService.MatterT3ImportService;
        const status = yield* service.inspect;
        assert.equal(status.status, "not_found");
        assert.equal(status.projectCount, 0);
        assert.equal(status.chatCount, 0);

        const err = yield* service.importFromT3.pipe(Effect.flip);
        assert.equal(err.reason, "not_found");
      }).pipe(Effect.provide(makeMatterTestLayer(emptyHome)));
    }).pipe(Effect.scoped),
  );

  it.effect("refuses cleanly when T3 Code points to the same database as Matter", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const homeDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-import-same-" });
      const sameDir = yield* fs.realPath(
        yield* fs.makeTempDirectoryScoped({ prefix: "matter-same-" }),
      );
      const configLayer = ServerConfig.layerTest(process.cwd(), sameDir);
      const sqliteLayer = Sqlite.layerConfig.pipe(Layer.provide(configLayer));
      const layer = MatterT3ImportService.layer.pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            configLayer,
            sqliteLayer,
            layerSettings.pipe(Layer.provide(configLayer)),
            Layer.succeed(HostProcess.HomeDirectory, homeDir),
            Layer.succeed(HostProcess.Platform, "linux"),
            Layer.succeed(MatterT3ImportService.MatterT3SourceBaseDir, sameDir),
          ),
        ),
      );

      yield* Effect.gen(function* () {
        const service = yield* MatterT3ImportService.MatterT3ImportService;
        const status = yield* service.inspect;
        assert.equal(status.status, "same_install");
        const err = yield* service.importFromT3.pipe(Effect.flip);
        assert.equal(err.reason, "same_install");
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped),
  );

  it.effect(
    "refuses cleanly when T3 database is newer (including only in WAL) without writing to it",
    () =>
      Effect.gen(function* () {
        const source = yield* createT3SourceFixture({
          extraMigrationId: BUILD_MIGRATION_HEAD + 1,
          extraMigrationInWalOnly: true,
        });
        const before = yield* readTree(source.t3Home);

        yield* Effect.gen(function* () {
          const service = yield* MatterT3ImportService.MatterT3ImportService;
          const status = yield* service.inspect;
          assert.equal(status.status, "schema_newer");
          assert.equal(status.sourceMigrationHead, BUILD_MIGRATION_HEAD + 1);
          assert.equal(status.targetMigrationHead, BUILD_MIGRATION_HEAD);

          const err = yield* service.importFromT3.pipe(Effect.flip);
          assert.equal(err.reason, "schema_newer");
          assert.equal(err.sourceMigrationHead, BUILD_MIGRATION_HEAD + 1);
        }).pipe(Effect.provide(makeMatterTestLayer(source.homeDir)));

        assert.deepEqual(yield* readTree(source.t3Home), before);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "refuses while T3 Code has work only it can finish: a V1 database, unimported V1 chats, a live run",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;

        // V1 state.sqlite only (no statev2.sqlite)
        const legacyHome = yield* fs.makeTempDirectoryScoped({ prefix: "t3-import-v1-" });
        const legacyStateDir = path.join(legacyHome, ".t3", "userdata");
        yield* fs.makeDirectory(legacyStateDir, { recursive: true });
        yield* fs.writeFileString(path.join(legacyStateDir, "state.sqlite"), "placeholder");
        yield* Effect.gen(function* () {
          const service = yield* MatterT3ImportService.MatterT3ImportService;
          const status = yield* service.inspect;
          assert.equal(status.status, "schema_older");
          assert.equal(status.sourceMigrationHead, null);
          const err = yield* service.importFromT3.pipe(Effect.flip);
          assert.equal(err.reason, "schema_older");
        }).pipe(Effect.provide(makeMatterTestLayer(legacyHome)));

        // Unimported V1 rows in projection_threads
        const pendingSource = yield* createT3SourceFixture({ pendingLegacyThread: true });
        yield* Effect.gen(function* () {
          const service = yield* MatterT3ImportService.MatterT3ImportService;
          const status = yield* service.inspect;
          assert.equal(status.status, "schema_older");
          const err = yield* service.importFromT3.pipe(Effect.flip);
          assert.equal(err.reason, "schema_older");
        }).pipe(Effect.provide(makeMatterTestLayer(pendingSource.homeDir)));

        const runningSource = yield* createT3SourceFixture({ runningChat: true });
        yield* Effect.gen(function* () {
          const service = yield* MatterT3ImportService.MatterT3ImportService;
          assert.equal((yield* service.inspect).status, "source_running");
          assert.equal((yield* service.importFromT3.pipe(Effect.flip)).reason, "source_running");
        }).pipe(Effect.provide(makeMatterTestLayer(runningSource.homeDir)));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "imports from an older T3 Code through an upgraded copy, leaving its folder alone",
    () =>
      Effect.gen(function* () {
        const source = yield* createT3SourceFixture({
          toMigrationInclusive: 110,
        });
        const before = yield* readTree(source.t3Home);
        yield* Effect.gen(function* () {
          const service = yield* MatterT3ImportService.MatterT3ImportService;
          const sql = yield* SqlClient.SqlClient;
          const status = yield* service.inspect;
          assert.equal(status.status, "ready");
          assert.equal(status.sourceMigrationHead, 110);
          yield* service.importFromT3;
          const threads = yield* sql`SELECT thread_id FROM orchestration_v2_projection_threads`;
          assert.isTrue(threads.length > 0);
        }).pipe(Effect.provide(makeMatterTestLayer(source.homeDir)));
        assert.deepEqual(yield* readTree(source.t3Home), before);
      }).pipe(Effect.scoped),
  );

  it.effect("refuses cleanly on diverged schema, empty source, and corrupt database", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;

      const diverged = yield* createT3SourceFixture({ divergedMigration: true });
      yield* Effect.gen(function* () {
        const service = yield* MatterT3ImportService.MatterT3ImportService;
        assert.equal((yield* service.inspect).status, "schema_incompatible");
        assert.equal((yield* service.importFromT3.pipe(Effect.flip)).reason, "schema_incompatible");
      }).pipe(Effect.provide(makeMatterTestLayer(diverged.homeDir)));

      const empty = yield* createT3SourceFixture({ empty: true });
      yield* Effect.gen(function* () {
        const service = yield* MatterT3ImportService.MatterT3ImportService;
        assert.equal((yield* service.inspect).status, "empty");
        assert.equal((yield* service.importFromT3.pipe(Effect.flip)).reason, "empty");
      }).pipe(Effect.provide(makeMatterTestLayer(empty.homeDir)));

      const corruptHome = yield* fs.makeTempDirectoryScoped({ prefix: "t3-import-corrupt-" });
      const corruptState = path.join(corruptHome, ".t3", "userdata");
      yield* fs.makeDirectory(corruptState, { recursive: true });
      yield* fs.writeFileString(path.join(corruptState, "statev2.sqlite"), "not a sqlite db");
      yield* Effect.gen(function* () {
        const service = yield* MatterT3ImportService.MatterT3ImportService;
        assert.equal((yield* service.inspect).status, "unreadable");
        assert.equal((yield* service.importFromT3.pipe(Effect.flip)).reason, "unreadable");
      }).pipe(Effect.provide(makeMatterTestLayer(corruptHome)));
    }).pipe(Effect.scoped),
  );

  it.effect(
    "enforces auth scopes and returns proper HTTP status codes on /api/mattr/t3-import",
    () =>
      Effect.gen(function* () {
        const source = yield* createT3SourceFixture();
        const basePlatformLayer = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);
        const serverConfigLayer = ServerConfig.layerTest(process.cwd(), {
          prefix: "matter-http-",
        }).pipe(Layer.provideMerge(basePlatformLayer));
        const sqliteLayer = Sqlite.layerConfig.pipe(Layer.provide(serverConfigLayer));

        const { handler, dispose } = HttpRouter.toWebHandler(
          layerMatterT3Import.pipe(
            Layer.provide(
              Layer.mergeAll(
                serverConfigLayer,
                sqliteLayer,
                layerSettings.pipe(Layer.provide(serverConfigLayer)),
                Layer.succeed(HostProcess.HomeDirectory, source.homeDir),
                Layer.succeed(HostProcess.Platform, "linux"),
                Layer.succeed(MatterT3ImportService.MatterT3SourceBaseDir, undefined),
              ),
            ),
            Layer.provideMerge(
              // oxlint-disable-next-line t3code/no-mock-soup-in-tests -- exercise route auth scopes without an auth server
              Layer.mock(Auth.EnvironmentAuth)({
                authenticateHttpRequest: ({ headers }) => {
                  if (headers.authorization === "owner") {
                    return Effect.succeed({
                      sessionId: AuthSessionId.make("owner"),
                      subject: "owner",
                      method: "bearer-access-token" as const,
                      scopes: ["orchestration:read", "orchestration:operate", "settings:write"],
                    });
                  }
                  if (headers.authorization === "reader") {
                    return Effect.succeed({
                      sessionId: AuthSessionId.make("reader"),
                      subject: "reader",
                      method: "bearer-access-token" as const,
                      scopes: ["orchestration:read"],
                    });
                  }
                  return Effect.fail(new Auth.ServerAuthMissingCredentialError());
                },
              }),
            ),
          ),
          { disableLogger: true },
        );
        yield* Effect.addFinalizer(() => Effect.promise(dispose));

        const call = (method: "GET" | "POST", auth?: string) =>
          Effect.promise(() =>
            handler(
              new Request(`http://localhost${MATTER_T3_IMPORT_PATH}`, {
                method,
                headers: auth ? { authorization: auth } : {},
              }),
            ),
          );

        expect((yield* call("GET")).status).toBe(401);
        expect((yield* call("POST", "reader")).status).toBe(403);

        const getRes = yield* call("GET", "reader");
        expect(getRes.status).toBe(200);
        const status = yield* decodeStatus(yield* Effect.promise(() => getRes.json()));
        expect(status.status).toBe("ready");
        expect(status.projectCount).toBe(2);
        expect(status.chatCount).toBe(2);

        const postRes = yield* call("POST", "owner");
        expect(postRes.status).toBe(200);
        const result = yield* decodeResult(yield* Effect.promise(() => postRes.json()));
        expect(result.projectCount).toBe(2);
        expect(result.chatCount).toBe(2);
        expect(result.settingsCopied).toBe(true);

        const secondPost = yield* call("POST", "owner");
        expect(secondPost.status).toBe(409);
        const conflict = (yield* Effect.promise(() => secondPost.json())) as { error: string };
        expect(conflict.error).toBe("destination_not_empty");
      }).pipe(Effect.scoped),
  );
});
