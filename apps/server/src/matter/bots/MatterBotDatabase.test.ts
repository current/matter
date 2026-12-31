import * as TestClock from "effect/testing/TestClock";
import { makeDailyCheckIn, makeScratchpad, openScratchpad } from "./turns/dailyCheckIn.ts";
import { noteReplyElsewhere, routineContext, recentChat } from "./turns/routineContext.ts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  ProjectId,
  ScheduledTaskId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { matterBotMainThreadId, type MatterBot } from "@t3tools/contracts/matterNativeBots";
import type { OrchestrationV2Run } from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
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
      yield* sql`DROP TABLE matter_bot_scratchpad`;
      yield* sql`CREATE TABLE matter_bot_scratchpad(id TEXT PRIMARY KEY,bot_id TEXT,title TEXT,notes TEXT,status TEXT CHECK(status IN ('open','parked','done')),created_at TEXT,updated_at TEXT)`;
      yield* sql`INSERT INTO matter_bot_scratchpad VALUES('old','scout','Ship','notes','parked','then','then')`;
      yield* start;
      yield* start;
      const pad = yield* makeScratchpad;
      expect(yield* pad.update("scout", { id: "old", status: "waiting" })).toMatchObject({
        title: "Ship",
        notes: "notes",
        status: "waiting",
        dueAt: null,
      });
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

    const unisolatedSelection = { instanceId: selection.instanceId, model: "field" };
    const projectId = ProjectId.make("project-with-isolation-exempt");
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO projection_projects(project_id,title,workspace_root,scripts_json,created_at,updated_at)
      VALUES(${projectId},'Proj','/projects/proj','[]','2026-12-13T00:00:00.000Z','2026-12-13T00:00:00.000Z')`;
    const withUnisolated = Layer.mergeAll(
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
            supportsBotToolIsolation: false,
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
    const modelService = yield* makeNewBotModel(() =>
      Effect.die("Should not create bot with unisolated provider"),
    ).pipe(Effect.provide(withUnisolated));
    expect(
      (yield* Effect.flip(
        modelService.set(env, {
          environmentId: env,
          projectId: null,
          expectedRevision: 3,
          selection: unisolatedSelection,
        }),
      )).reason,
    ).toBe("conflict");
    expect(
      yield* modelService.set(env, {
        environmentId: env,
        projectId,
        expectedRevision: 3,
        selection: unisolatedSelection,
      }),
    ).toMatchObject({ revision: 4, selection: unisolatedSelection, available: true });
  }).pipe(Effect.provide(Layer.provideMerge(Database.layer, Sqlite.layerMemory))),
);

it.effect(
  "resolveDefault prefers antigravity gemini-helium unless unavailable or overridden by a saved default",
  () =>
    Effect.gen(function* () {
      const env = EnvironmentId.make("north");
      const codexId = ProviderInstanceId.make("codex");
      const agyId = ProviderInstanceId.make("antigravity");
      const codexProvider = {
        instanceId: codexId,
        driver: ProviderDriverKind.make("codex"),
        status: "ready" as const,
        enabled: true,
        installed: true,
        version: "test",
        auth: { status: "authenticated" as const },
        checkedAt: "2026-12-13T00:00:00.000Z",
        slashCommands: [],
        skills: [],
        models: [
          { slug: "field", name: "Field", isCustom: false, isDefault: true, capabilities: null },
        ],
      };
      const antigravityProvider = (enabled: boolean) => ({
        instanceId: agyId,
        driver: ProviderDriverKind.make("antigravity"),
        status: "ready" as const,
        enabled,
        installed: true,
        version: "test",
        auth: { status: "authenticated" as const },
        checkedAt: "2026-12-13T00:00:00.000Z",
        slashCommands: [],
        skills: [],
        models: [
          {
            slug: "gemini-helium",
            name: "Gemini Helium",
            isCustom: false,
            capabilities: {
              optionDescriptors: [
                {
                  type: "select" as const,
                  id: "thought_level",
                  role: "reasoning" as const,
                  label: "Thinking",
                  options: [
                    { id: "low", label: "Low" },
                    { id: "medium", label: "Medium" },
                    { id: "high", label: "High" },
                  ],
                },
              ],
            },
          },
        ],
      });
      const makeService = (
        providers: ReadonlyArray<typeof codexProvider | ReturnType<typeof antigravityProvider>>,
        antigravityEnabled: boolean,
      ) =>
        makeNewBotModel(() => Effect.die("unused")).pipe(
          Effect.provide(
            Layer.mergeAll(
              Layer.mock(Folders.ManagedProjectFolders)({
                namedProjectsRoot: "/projects",
                scratchRoot: Effect.succeedSome("/scratch"),
              }),
              Layer.mock(ServerSettingsService)({
                getSettings: Effect.succeed({
                  ...DEFAULT_SERVER_SETTINGS,
                  providerInstances: {
                    ...DEFAULT_SERVER_SETTINGS.providerInstances,
                    [agyId]: {
                      driver: ProviderDriverKind.make("antigravity"),
                      enabled: antigravityEnabled,
                    },
                  },
                }),
              }),
              Layer.mock(ProviderRegistry)({
                getProviders: Effect.succeed(providers),
              }),
            ),
          ),
        );

      const withHelium = yield* makeService([codexProvider, antigravityProvider(true)], true);
      expect(yield* withHelium.resolveDefault(null)).toEqual({
        instanceId: agyId,
        model: "gemini-helium",
        options: [{ id: "thought_level", value: "medium" }],
      });

      const withoutHelium = yield* makeService([codexProvider, antigravityProvider(false)], false);
      expect(yield* withoutHelium.resolveDefault(null)).toEqual({
        instanceId: codexId,
        model: "field",
      });

      // Saving a custom default overrides gemini-helium; clearing it restores gemini-helium.
      const saved = { instanceId: codexId, model: "field" };
      yield* withHelium.set(env, {
        environmentId: env,
        projectId: null,
        expectedRevision: 0,
        selection: saved,
      });
      expect(yield* withHelium.resolveDefault(null)).toEqual(saved);
      yield* withHelium.set(env, {
        environmentId: env,
        projectId: null,
        expectedRevision: 1,
        selection: null,
      });
      expect(yield* withHelium.resolveDefault(null)).toEqual({
        instanceId: agyId,
        model: "gemini-helium",
        options: [{ id: "thought_level", value: "medium" }],
      });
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
        expect((yield* service.list()).tasks[0]).toMatchObject({
          botId: "scout",
          threadId,
          inChat: false,
        });
        yield* service.upsert({ ...input, inChat: true });
        expect((yield* service.list()).tasks[0]?.inChat).toBe(true);
        expect((yield* service.upsert(input)).task).toMatchObject({ botId: "scout", inChat: true });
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

it.effect(
  "check-ins park abandoned work, respect opt-in, and persist the daily and failure windows",
  () =>
    Effect.gen(function* () {
      const id = "11111111-1111-4111-8111-111111111111";
      const threadId = matterBotMainThreadId(id);
      const shell = liveThreadShell(threadId, { activeRunId: null });
      const bot = {
        id,
        mainThreadId: threadId,
        projectId: null,
        enabled: true,
        dailyCheckIns: true,
        archivedAt: null,
      } as MatterBot;
      const sent: Threads.ThreadManagementSendInput[] = [];
      const reconcile = yield* makeDailyCheckIn.pipe(
        Effect.provide(
          Layer.mock(Threads.ThreadManagementService)({
            getThreadShell: () => Effect.succeed(shell),
            sendToThread: (input) => {
              sent.push(input);
              if (sent.length === 2)
                return Effect.fail(
                  new Threads.ThreadManagementThreadNotFoundError({
                    projectId: shell.projectId,
                    threadId,
                  }),
                );
              return Effect.succeed({ delivery: "started" } as Threads.ThreadManagementSendResult);
            },
          }),
        ),
      );
      const pad = yield* makeScratchpad;
      const dueAt = "2027-01-01T00:00:00.000Z";
      const waiting = yield* pad.add(id, {
        title: "Shipment",
        status: "waiting",
        dueAt,
        routineId: "watch",
      });
      expect(yield* pad.list(id, "waiting")).toEqual([waiting]);
      expect(yield* openScratchpad(yield* SqlClient.SqlClient, id)).toContain(dueAt);
      expect(yield* pad.update(id, { id: waiting.id, status: "done", dueAt: null })).toMatchObject({
        status: "done",
        dueAt: null,
        routineId: "watch",
      });
      expect(yield* openScratchpad(yield* SqlClient.SqlClient, id)).not.toContain(waiting.id);
      const old = yield* pad.add(id, { title: "expired" });
      yield* TestClock.adjust("15 days");
      const entry = yield* pad.add(id, { title: "Decide", notes: "</scratchpad_items>" });
      expect(yield* pad.list("other")).toEqual([]);
      expect(
        (yield* Effect.flip(pad.update("other", { id: entry.id, status: "done" }))).reason,
      ).toBe("not_found");
      yield* reconcile([bot]);
      expect(sent).toHaveLength(0);
      expect((yield* pad.list(id, "parked"))[0]?.id).toBe(old.id);
      const open = yield* openScratchpad(yield* SqlClient.SqlClient, id);
      expect(open).toContain(entry.id);
      expect(open).not.toContain(old.id);
      yield* TestClock.adjust("13 hours");
      yield* reconcile([{ ...bot, dailyCheckIns: false }]);
      expect(sent).toHaveLength(0);
      yield* reconcile([bot]);
      yield* reconcile([bot]);
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({
        hiddenPrompt: true,
        trigger: "routine",
        freshContext: true,
        threadId,
      });
      expect(sent[0]?.text).toContain("&lt;/scratchpad_items&gt;");
      expect(sent[0]?.text).toContain("NO_RESPONSE");
      yield* TestClock.adjust("24 hours");
      yield* reconcile([bot]);
      expect(sent).toHaveLength(2);
      yield* TestClock.adjust("6 days");
      yield* reconcile([bot]);
      expect(sent).toHaveLength(2);
      yield* TestClock.adjust("1 day");
      yield* reconcile([bot]);
      expect(sent).toHaveLength(3);
      yield* pad.update(id, { id: entry.id, status: "done" });
      expect(yield* pad.list(id, "open")).toEqual([]);
      expect((yield* Effect.flip(pad.remove("other", entry.id))).reason).toBe("not_found");
      expect((yield* pad.remove(id, entry.id)).title).toBe("Decide");
      expect((yield* Effect.flip(pad.remove(id, entry.id))).reason).toBe("not_found");
    }).pipe(Effect.provide(Layer.provideMerge(Database.layer, Sqlite.layerMemory))),
);

it.effect(
  "beside-chat history quotes two results, skips hidden inputs and carries a report across a silent run",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const thread = ThreadId.make("matter-bot-scout");
      const task = ScheduledTaskId.make("watch");
      for (let i = 1; i <= 5; i++) {
        const id = "r" + i;
        const message = "input" + i;
        const owner = i === 5;
        yield* sql`INSERT INTO orchestration_v2_projection_runs(run_id,thread_id,ordinal,provider,status,requested_at,completed_at,payload_json)
 VALUES(${id},${thread},${i},'codex','completed','now','now',json_object('userMessageId',${message},'freshContext',1,'marksUnread',${i <= 3 ? 1 : 0}))`;
        yield* sql`INSERT INTO orchestration_v2_projection_messages(message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
 VALUES(${message},${thread},${id},'user',0,${id},${id},json_object('text','synthetic','hidden',${owner ? 0 : 1},'createdBy','user','scheduledTaskId',${task}))`;
        if (i <= 3)
          yield* sql`INSERT INTO orchestration_v2_projection_messages(message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
 VALUES(${"reply" + i},${thread},${id},'assistant',0,${id},${id},json_object('text',${"report " + i}))`;
      }
      const run = { ordinal: 5, freshContext: true } as OrchestrationV2Run;
      const parts = yield* routineContext(sql, thread, task, run);
      expect(parts.join(" ")).not.toContain("synthetic");
      expect(parts.at(-1)).toBe('["report 2","report 3"]');
      expect(yield* noteReplyElsewhere(sql, thread, run)).toContain("report 3");
      expect(yield* noteReplyElsewhere(sql, thread, { ...run, ordinal: 6 })).toBe("");
      yield* sql`UPDATE orchestration_v2_projection_messages SET payload_json='{"text":"Ship Tuesday","createdBy":"user"}' WHERE message_id='input5'`;
      for (let i = 6; i <= 22; i++) {
        const id = "r" + i;
        yield* sql`INSERT INTO orchestration_v2_projection_runs(run_id,thread_id,ordinal,provider,status,requested_at,completed_at,payload_json)
          VALUES(${id},${thread},${i},'codex','completed','now','now','{"userMessageId":"input1"}')`;
        yield* sql`INSERT INTO orchestration_v2_projection_messages(message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
          VALUES(${"reply" + i},${thread},${id},'assistant',0,${id},${id},json_object('text',${"report " + i}))`;
      }
      const crowded = (yield* routineContext(sql, thread, task, { ...run, ordinal: 23 })).join(" ");
      expect(crowded.match(/Owner: Ship Tuesday/g)).toHaveLength(1);
      expect(crowded.match(/report 22/g)).toHaveLength(1);
      expect(crowded.match(/report 21/g)).toHaveLength(1);
      const text = recentChat(
        Array.from({ length: 12 }, (_, i) => ({
          role: i === 9 ? "user" : "assistant",
          text: String(i) + "x".repeat(3000),
        })),
      );
      expect(text).toContain("Owner: 9");
      expect(text.length).toBeLessThanOrEqual(16000);
      expect(text.split("\n").every((line) => line.length <= 2000)).toBe(true);
    }).pipe(Effect.provide(Sqlite.layerMemory)),
);
