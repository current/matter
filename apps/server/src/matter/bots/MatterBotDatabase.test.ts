import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { expect, it } from "@effect/vitest";
import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ProviderDriverKind,
  ProjectId,
  ProviderInstanceId,
  ScheduledTaskId,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { ServerSettingsService } from "../../serverSettings.ts";
import { ProviderRegistry } from "../../provider/ProviderRegistry.ts";
import { makeNewBotModel } from "./matterNewBotModel.ts";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { liveThreadShell } from "../../mcp/McpToolAccess.testkit.ts";
import * as Launch from "../../orchestration-v2/ThreadLaunchService.ts";
import * as Threads from "../../orchestration-v2/ThreadManagementService.ts";
import * as Sqlite from "../../persistence/Sqlite.ts";
import * as ManagedPolicy from "../../policy/ManagedPolicy.ts";
import * as Folders from "../../project/ManagedProjectFolders.ts";
import * as Tasks from "../../scheduledTasks/ScheduledTaskService.ts";
import * as Scheduler from "../../scheduling/Scheduler.ts";
import * as Secrets from "../../secrets/SecretRequests.ts";
import { latestReplies } from "./inbox/matterBotInboxHttp.ts";
import * as Database from "./MatterBotDatabase.ts";
import * as Bots from "./MatterBotService.ts";

it.effect(
  "initializes from upstream alone and preserves the schema, migration history and bot data on repeated startup",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const upstreamSchema = sql`SELECT type,name,sql FROM sqlite_schema WHERE tbl_name NOT GLOB 'matter_bot_*' AND tbl_name NOT GLOB 'matter_routine_*' ORDER BY type,name`;
      const migrationHistory = sql`SELECT * FROM effect_sql_migrations ORDER BY migration_id`;
      const before = yield* upstreamSchema;
      const migrations = yield* migrationHistory;
      expect(
        yield* sql`SELECT name FROM sqlite_schema WHERE name GLOB 'matter_bot_*' OR name GLOB 'matter_routine_*'`,
      ).toEqual([]);
      const start = Effect.void.pipe(Effect.provide(Layer.fresh(Database.layer)));
      yield* start;
      yield* sql`INSERT INTO matter_bot_router(id,cursor) VALUES(1,42)`;
      yield* sql`INSERT INTO matter_bot_turns VALUES('run','scout','2026-12-06')`;
      yield* sql`INSERT INTO matter_bot_finished_runs VALUES('scout','run',0)`;
      yield* start;
      expect(yield* upstreamSchema).toEqual(before);
      expect(yield* migrationHistory).toEqual(migrations);
      expect(yield* sql`SELECT cursor FROM matter_bot_router`).toEqual([{ cursor: 42 }]);
      expect(yield* sql`SELECT run_id FROM matter_bot_turns`).toEqual([{ run_id: "run" }]);
      expect(yield* sql`SELECT run_id FROM matter_bot_finished_runs`).toEqual([{ run_id: "run" }]);
    }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect("opening New Bot and clearing a saved model never revive a stale default", () =>
  Effect.gen(function* () {
    const env = EnvironmentId.make("north");
    const scope = { environmentId: env, projectId: null };
    const selection = { instanceId: ProviderInstanceId.make("codex"), model: "field" };
    const services = Layer.mergeAll(
      Layer.mock(Folders.ManagedProjectFolders)({
        namedProjectsRoot: "/projects",
        scratchRoot: Effect.succeedSome("/scratch"),
      }),
      Layer.mock(ServerSettingsService)({ getSettings: Effect.succeed(DEFAULT_SERVER_SETTINGS) }),
      Layer.mock(ProviderRegistry)({
        getProviders: Effect.succeed([
          {
            instanceId: selection.instanceId,
            driver: ProviderDriverKind.make("codex"),
            status: "ready" as const,
            enabled: true,
            installed: true,
            version: "test",
            auth: { status: "authenticated" as const },
            checkedAt: "2026-12-13T00:00:00.000Z",
            slashCommands: [],
            skills: [],
            models: [{ slug: "field", name: "Field", isCustom: false, capabilities: null }],
          },
        ]),
      }),
    );
    const open = makeNewBotModel(() => Effect.die("A stale selection reached bot creation")).pipe(
      Effect.provide(services),
    );
    const first = yield* open;
    expect(yield* first.review(env, scope)).toMatchObject({ revision: 0, selection: null });
    const update = { ...scope, expectedRevision: 0, selection };
    const saved = yield* first.set(env, update);
    const second = yield* open;
    expect(yield* second.review(env, scope)).toEqual(saved);
    expect((yield* Effect.flip(second.set(env, update))).reason).toBe("conflict");
    const stale = {
      environmentId: env,
      expectedRevision: saved.revision,
      bot: {
        name: "Finch",
        rolePrompt: "Record counts",
        providerInstanceId: selection.instanceId,
        model: selection.model,
        avatar: { kind: "mascot", shape: 1, color: "blue" },
      },
    } as const;
    expect(
      (yield* Effect.flip(
        second.createWithDefault(env, { ...stale, bot: { ...stale.bot, model: "other" } }),
      )).reason,
    ).toBe("conflict");
    expect(
      (yield* Effect.flip(
        second.set(env, {
          ...update,
          expectedRevision: 1,
          selection: { ...selection, model: "other" },
        }),
      )).reason,
    ).toBe("conflict");
    expect(
      yield* second.set(env, { ...update, expectedRevision: 1, selection: null }),
    ).toMatchObject({ revision: 2, selection: null });
    yield* second.set(env, { ...update, expectedRevision: 2 });
    expect((yield* Effect.flip(first.createWithDefault(env, stale))).reason).toBe("conflict");
    expect(yield* first.review(env, scope)).toMatchObject({ revision: 3, selection });
    expect(yield* (yield* SqlClient.SqlClient)`SELECT project_id FROM projection_projects`).toEqual(
      [],
    );
  }).pipe(Effect.provide(Layer.provideMerge(Database.layer, Sqlite.layerMemory))),
);

it.effect(
  "saves routines alongside their tasks, preserves the binding on legacy edits, and removes it on detach or delete",
  () =>
    Effect.gen(function* () {
      const projectId = ProjectId.make("vm");
      const threadId = ThreadId.make("scout-thread");
      const layer = Tasks.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            ManagedPolicy.layerTest(),
            NodeCrypto.layer,
            Layer.succeed(Scheduler.Scheduler, { register: () => Effect.void }),
            Layer.mock(Launch.ThreadLaunchService)({}),
            Layer.mock(Secrets.SecretRequests)({}),
            Layer.mock(Folders.ManagedProjectFolders)({
              namedProjectsRoot: "/projects",
              isScratchProject: () => Effect.succeed(false),
            }),
            Layer.mock(Threads.ThreadManagementService)({
              getThreadShell: () => Effect.succeed({ ...liveThreadShell(threadId), projectId }),
            }),
            Layer.mock(Bots.MatterBotService)({ ensureMainThread: () => Effect.succeed(threadId) }),
          ),
        ),
      );
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const service = yield* Tasks.ScheduledTaskService;
        const input = {
          id: ScheduledTaskId.make("routine"),
          title: "Triage",
          prompt: "Review issues",
          enabled: false,
          schedule: { type: "interval", everyMs: 60000 },
          projectId,
          workspaceStrategy: { type: "root" },
          modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "test" },
          runtimeMode: "approval-required",
          interactionMode: "default",
        } as const;
        const binding = sql`SELECT bot_id FROM matter_bot_routines WHERE task_id=${input.id}`;
        yield* service.upsert({ ...input, botId: "scout" });
        expect((yield* service.list()).tasks[0]).toMatchObject({ botId: "scout", threadId });
        expect((yield* service.upsert(input)).task.botId).toBe("scout");
        yield* service.upsert({ ...input, botId: null });
        expect(yield* binding).toEqual([]);
        yield* service.upsert({ ...input, botId: "scout" });
        yield* service.delete({ id: input.id });
        expect(yield* binding).toEqual([]);
        expect((yield* service.upsert(input)).task.botId).toBeUndefined();
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect(
  "limits inbox excerpts to the newest 50 bot replies without scanning unrelated runs",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* Effect.void.pipe(Effect.provide(Database.layer));
      yield* sql`WITH RECURSIVE nums(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM nums WHERE i<2000)
      INSERT INTO orchestration_v2_projection_runs(run_id,thread_id,ordinal,provider,status,requested_at,completed_at,payload_json)
      SELECT 'r'||i, CASE WHEN i>52 THEN 'other' WHEN i=51 THEN 'matter-topic-a' ELSE 'matter-bot-scout' END,
        i,'codex','completed','now',printf('%04d',i),'{}' FROM nums`;
      yield* sql`INSERT INTO matter_bot_finished_runs
      SELECT 'scout',run_id,ordinal=52 FROM orchestration_v2_projection_runs WHERE ordinal<=53`;
      yield* sql`INSERT INTO orchestration_v2_projection_turn_items(turn_item_id,thread_id,run_id,ordinal,type,status,updated_at,payload_json)
      VALUES ('a','matter-topic-a','r51',1,'assistant_message','completed','now','{"text":"first"}'),
      ('b','matter-topic-a','r51',2,'assistant_message','completed','now',json_object('text',${"x".repeat(250)})),
      ('c','matter-bot-scout','r1',1,'assistant_message','completed','now','invalid')`;
      const query = latestReplies(sql);
      const plan = (yield* sql<{ detail: string }>`EXPLAIN QUERY PLAN ${query}`).map(
        (row) => row.detail,
      );
      expect(plan.some((step) => step.startsWith("SEARCH r ") && step.includes("run_id=?"))).toBe(
        true,
      );
      const rows = yield* query;
      expect(rows.map((row) => row.run_id)).toEqual(
        Array.from({ length: 50 }, (_, i) => "r" + (51 - i)),
      );
      expect(rows[0]?.excerpt).toBe("x".repeat(240));
      expect(rows[1]?.excerpt).toBeNull();
    }).pipe(Effect.provide(Sqlite.layerMemory)),
);
