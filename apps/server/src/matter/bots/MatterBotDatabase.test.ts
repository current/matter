import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { expect, it } from "@effect/vitest";
import { ProjectId, ProviderInstanceId, ScheduledTaskId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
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
