import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { EnvironmentId, ProjectId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as DateTime from "effect/DateTime";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as Addons from "../../bots/AddonConfigService.ts";
import { RunId } from "@t3tools/contracts";
import { makeTurnContext } from "./matterBotTurnContext.ts";
import * as Config from "../../config.ts";
import * as Sqlite from "../../persistence/Sqlite.ts";
import * as Database from "./MatterBotDatabase.ts";
import * as Store from "./MatterBotStore.ts";
import { readHealth } from "./matterBotHealth.ts";
import { searchRecall, forgetRecall } from "./matterBotRecall.ts";

const deps = Layer.mergeAll(Database.layer, Store.layer, Addons.layer).pipe(
  Layer.provideMerge(Sqlite.layerMemory),
  Layer.provide(Config.layerTest(process.cwd(), { prefix: "bot-recall-" })),
  Layer.provide(NodeServices.layer),
);
const setup = Effect.gen(function* () {
  const store = yield* Store.MatterBotStore;
  const sql = yield* SqlClient.SqlClient;
  const main = ThreadId.make("main");
  const created = yield* store.create(
    {
      name: "Scout",
      rolePrompt: "Review releases",
      providerInstanceId: ProviderInstanceId.make("devReplay"),
      model: "test",
      avatar: { kind: "mascot", shape: 2, color: "cyan" },
    },
    "user",
  );
  const bot = yield* store.update(created.id, { mainThreadId: main, usageCap: 1 });
  for (const [id, root] of [
    ["main", "main"],
    ["child", "main"],
    ["other", "other"],
  ] as const)
    yield* sql`INSERT INTO orchestration_v2_projection_threads(thread_id,project_id,title,default_provider,runtime_mode,interaction_mode,created_at,updated_at,payload_json)
      VALUES(${id},'proj',${id},'test','approval-required','default','now','now',${JSON.stringify({ lineage: { rootThreadId: root } })})`;
  return { sql, store, bot };
});

it.effect(
  "ranks matching files and owned chats, indexes edits incrementally, and forgets only the selected entry",
  () =>
    Effect.gen(function* () {
      const { sql, store, bot } = yield* setup;
      for (const [id, thread, text] of [
        ["c", "child", "quartz from earlier chat"],
        ["p", "other", "quartz from private chat"],
      ] as const)
        yield* sql`INSERT INTO orchestration_v2_projection_messages(message_id,thread_id,role,streaming,created_at,updated_at,payload_json)
      VALUES(${id},${thread},'assistant',0,'now','now',${JSON.stringify({ text })})`;
      const path = "topics/parts.md";
      const initial = yield* store.writeMemory(bot.id, {
        path,
        expectedSha256: null,
        content: "quartz solenoid\nquartz\nuntouched line",
      });
      const search = (query: string) =>
        searchRecall(sql, store, bot, query, EnvironmentId.make("host"));
      const first = yield* search("quartz solenoid");
      expect(first[0]).toMatchObject({ source: path, snippet: "quartz solenoid" });
      expect(first.map((r) => r.snippet)).toContain("quartz from earlier chat");
      expect(first).toHaveLength(3);
      const message = first.find((r) => r.source === "message/c")!;
      expect(message.link).toContain("/threads/host/child");
      expect(first[0]!.link).toContain("file=topics%2Fparts.md");
      const changes = sql`SELECT total_changes() AS n`;
      const before = yield* changes;
      expect(yield* search("quartz")).toHaveLength(3);
      expect(yield* changes).toEqual(before);
      yield* forgetRecall(sql, store, bot, message);
      expect(yield* search("earlier")).toEqual([]);
      expect(
        yield* sql`SELECT message_id FROM orchestration_v2_projection_messages WHERE message_id='c'`,
      ).toHaveLength(1);
      yield* store.writeMemory(bot.id, {
        path,
        expectedSha256: initial.sha256,
        content: "solenoid revised\nuntouched line",
      });
      expect((yield* forgetRecall(sql, store, bot, first[0]!).pipe(Effect.flip)).reason).toBe(
        "conflict",
      );
      const [revised] = yield* search("solenoid");
      expect(revised?.snippet).toBe("solenoid revised");
      yield* forgetRecall(sql, store, bot, revised!);
      expect((yield* store.readMemory(bot.id, path)).content).toBe("untouched line");
      expect(yield* search("quartz solenoid")).toEqual([]);
    }).pipe(Effect.provide(deps)),
);

it.effect("recalls the latest project updates even when older matches fill the result limit", () =>
  Effect.gen(function* () {
    const { sql, store, bot } = yield* setup;
    yield* store.writeMemory(bot.id, {
      path: "journal/2026-01-01.md",
      expectedSha256: null,
      content: Array.from({ length: 8 }, (_, i) => `Atlas-42 ships on January ${i + 10}`).join(
        "\n",
      ),
    });
    yield* store.writeMemory(bot.id, {
      path: "journal/2026-02-01.md",
      expectedSha256: null,
      content: "Atlas-42 ships on February 10\nAtlas-42 ships on February 18",
    });
    for (const [id, thread, role, date, text] of [
      ["a", "main", "assistant", "2026-01-02", "Atlas-42 ships on January 28"],
      ["z", "child", "assistant", "2026-02-02", "Atlas-42 ships on February 25"],
      ["count", "main", "assistant", "2026-02-03", "42 Atlas tests"],
      ["private", "other", "assistant", "2026-02-04", "Atlas-42 ships on February 26"],
      ["question", "main", "user", "2026-02-05", "What's the latest on Beacon?"],
    ] as const) {
      const at = `${date}T12:00:00.000Z`;
      yield* sql`INSERT INTO orchestration_v2_projection_messages(message_id,thread_id,role,streaming,created_at,updated_at,payload_json)
        VALUES(${id},${thread},${role},0,${at},${at},${JSON.stringify({ text })})`;
    }
    const hits = yield* searchRecall(sql, store, bot, "What's the latest on Atlas-42?");
    expect(hits.slice(0, 3).map((hit) => hit.snippet)).toEqual([
      "Atlas-42 ships on February 25",
      "Atlas-42 ships on February 18",
      "Atlas-42 ships on February 10",
    ]);
    const [earlier] = yield* searchRecall(sql, store, bot, "Atlas-42 January 28");
    expect(earlier?.source).toBe("message/a");
  }).pipe(Effect.provide(deps)),
);

it.effect(
  "derives bot health across its family, matches current usage parks and only proposes changes",
  () =>
    Effect.gen(function* () {
      const { sql, bot } = yield* setup;
      const now = yield* DateTime.now;
      const iso = DateTime.formatIso(now),
        old = DateTime.formatIso(DateTime.subtract(now, { hours: 25 }));
      const resume = DateTime.formatIso(DateTime.add(now, { hours: 2 }));
      for (const [id, thread, at] of [
        ["one", "child", iso],
        ["old", "main", old],
        ["foreign", "other", iso],
      ] as const)
        yield* sql`INSERT INTO orchestration_v2_projection_runs(run_id,thread_id,ordinal,provider,status,requested_at,completed_at,payload_json)
       VALUES(${id},${thread},1,'test','failed',${at},${at},'{}')`;
      yield* sql`INSERT INTO matter_bot_turns VALUES('one',${bot.id},${iso.slice(0, 10)})`;
      for (const [id, enabled] of [
        ["Daily", 1],
        ["Digest", 0],
      ] as const) {
        yield* sql`INSERT INTO scheduled_tasks(task_id,title,prompt,enabled,schedule_json,project_id,workspace_strategy_json,model_selection_json,runtime_mode,interaction_mode,created_by,creation_source,created_at,updated_at,next_run_at,last_run_status,run_count)
       VALUES(${id},${id},'test',${enabled},'{}','proj','{}','{}','approval-required','default','user','mcp',${iso},${iso},${resume},'idle',0)`;
        yield* sql`INSERT INTO matter_bot_routines VALUES(${id},${bot.id})`;
      }
      yield* sql`INSERT INTO matter_bot_usage_parks VALUES('Daily',${resume})`;
      expect(yield* readHealth(sql, bot)).toMatchObject({
        lastRun: { at: iso, outcome: "failed" },
        failures24h: 1,
        turns: 1,
        cap: 1,
        parked: [{ id: "Daily", resume }],
        suggestions: [{ kind: "cap" }, { kind: "routine", id: "Digest" }],
      });
      yield* sql`UPDATE scheduled_tasks SET next_run_at=NULL WHERE task_id='Daily'`;
      expect((yield* readHealth(sql, bot)).parked).toEqual([]);
      expect(yield* sql`SELECT enabled FROM scheduled_tasks WHERE task_id='Digest'`).toEqual([
        { enabled: 0 },
      ]);
    }).pipe(Effect.provide(deps)),
);

it.effect(
  "selects relevant memory from the incoming message, excludes its echo and counts uncapped turns once",
  () =>
    Effect.gen(function* () {
      const { sql, store, bot } = yield* setup;
      yield* store.update(bot.id, { usageCap: null });
      yield* (yield* Addons.AddonConfigService).setEnabled({ id: "matter-bots", enabled: true });
      yield* store.writeMemory(bot.id, {
        path: "playbooks/train.md",
        expectedSha256: null,
        content: "Tuesday solenoid calibration",
      });
      yield* sql`INSERT INTO orchestration_v2_projection_messages(message_id,thread_id,role,streaming,created_at,updated_at,payload_json)
    VALUES('incoming','main','user',0,'now','now','{"text":"solenoid incoming echo"}')`;
      const context = yield* makeTurnContext;
      const input = {
        id: ThreadId.make("child"),
        projectId: ProjectId.make("proj"),
        lineage: {
          rootThreadId: ThreadId.make("main"),
          parentThreadId: ThreadId.make("main"),
          relationshipToParent: "subagent" as const,
        },
      };
      const turn = context(input, RunId.make("run"), undefined, {
        id: "incoming",
        text: "solenoid",
      });
      const [entry] = yield* turn;
      expect(entry?.text).toContain("Tuesday solenoid calibration");
      expect(entry?.text).not.toContain("incoming echo");
      expect(Buffer.byteLength(entry!.text)).toBeLessThanOrEqual(12288);
      yield* turn;
      expect((yield* readHealth(sql, bot)).turns).toBe(1);
    }).pipe(Effect.provide(deps)),
);
