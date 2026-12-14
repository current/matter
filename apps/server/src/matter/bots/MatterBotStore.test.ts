// oxlint-disable effecttsgo/node-builtin-import -- This fixture places a real symlink outside the memory boundary.
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as SqlClient from "effect/sql/SqlClient";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { expect, it } from "@effect/vitest";
import {
  MATTER_BOT_UPKEEP_PROMPT,
  matterBotMainThreadId,
  matterBotTopicThreadId,
  matterRoomThreadId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  RunId,
  MessageId,
  type MatterBotCreateRequest,
} from "@t3tools/contracts";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as Config from "../../config.ts";
import * as Addons from "../../bots/AddonConfigService.ts";
import { liveThreadShell } from "../../mcp/McpToolAccess.testkit.ts";
import { CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES } from "../../provider/CodexDeveloperInstructions.ts";
import * as Database from "./MatterBotDatabase.ts";
import * as Store from "./MatterBotStore.ts";
import { botCompactCommand, nativeBotNotes } from "./matterBotProviderContext.ts";
import { makeTurnContext, makeTurnPreflight, withBotContext } from "./matterBotTurnContext.ts";

const deps = Layer.mergeAll(Store.layer, Addons.layer).pipe(
  Layer.provideMerge(Config.layerTest(process.cwd(), { prefix: "matter-bots-test-" })),
  Layer.provide(NodeServices.layer),
);
const scout: MatterBotCreateRequest = {
  name: "Scout",
  rolePrompt: "Review changes",
  providerInstanceId: ProviderInstanceId.make("codex"),
  model: "test",
  avatar: { kind: "mascot", shape: 2, color: "cyan" },
};
it.effect(
  "preserves registry and memory across restart, serializes competing saves, and rejects links outside memory",
  () =>
    Effect.gen(function* () {
      const store = yield* Store.MatterBotStore;
      expect(
        yield* store.hostStatus().pipe(Effect.provideService(HostProcess.Platform, "darwin")),
      ).toEqual({ writable: true, desktop: "unsupported", browserOnly: true });
      const bot = yield* store.create(scout, "user");
      expect((yield* store.readMemory(bot.id, "IDENTITY.md")).content).toContain(scout.rolePrompt);
      const { file } = yield* store.readMemory(bot.id, "MEMORY.md");
      const saves = yield* Effect.forEach(
        ["alpha", "beta"],
        (content) =>
          Effect.result(
            store.writeMemory(bot.id, { path: file.path, expectedSha256: file.sha256, content }),
          ),
        { concurrency: "unbounded" },
      );
      expect(saves.filter((s) => s._tag === "Success")).toHaveLength(1);
      expect(saves.flatMap((s) => (s._tag === "Failure" ? [s.failure.reason] : []))).toEqual([
        "conflict",
      ]);
      const reopened = yield* Store.make;
      expect(yield* reopened.list()).toEqual([bot]);
      const current = yield* store.update(bot.id, {
        grants: { ...bot.grants, browser: true, desktopApps: true },
        expectedGrants: bot.grants,
      });
      const afterRevocation = yield* store.update(bot.id, {
        grants: { ...current.grants, browser: false },
        expectedGrants: current.grants,
      });
      expect(afterRevocation.grants.desktopApps).toBe(false);
      expect(
        yield* Effect.flip(
          store.update(bot.id, {
            grants: { ...current.grants, delegate: !current.grants.delegate },
            expectedGrants: current.grants,
          }),
        ),
      ).toMatchObject({ reason: "conflict" });
      expect(yield* store.get(bot.id)).toEqual(afterRevocation);
      expect(afterRevocation).not.toHaveProperty("expectedGrants");
      const config = yield* Config.ServerConfig;
      const root = NodePath.join(config.stateDir, "matter-bots");
      yield* Effect.promise(() =>
        NodeFSP.symlink(
          NodePath.join(root, "bots.json"),
          NodePath.join(root, bot.id, "memory", "topics", "alias.md"),
        ),
      );
      for (const path of ["topics/alias.md", "../bots.json", "topics/../../outside.md"]) {
        expect(
          (yield* store
            .writeMemory(bot.id, { path, content: "bad", expectedSha256: null })
            .pipe(Effect.flip)).reason,
        ).toBe("invalid_path");
      }
      yield* Effect.promise(() => NodeFSP.writeFile(NodePath.join(root, "bots.json"), "{broken"));
      expect(yield* (yield* Store.make).list()).toEqual([]);
      const backup = (yield* Effect.promise(() => NodeFSP.readdir(root))).find((p) =>
        p.startsWith("bots.json.corrupt-"),
      );
      expect(
        yield* Effect.promise(() => NodeFSP.readFile(NodePath.join(root, backup!), "utf8")),
      ).toBe("{broken");
    }).pipe(Effect.provide(deps)),
);

it.effect("restores one retirement once, preserving memory and identity across restart", () =>
  Effect.gen(function* () {
    const store = yield* Store.MatterBotStore;
    const grants = { delegate: true, createBots: false, browser: true, messageBots: false };
    const projectId = ProjectId.make("scout-project");
    const created = yield* store.create({ ...scout, grants, projectId }, "user");
    const main = matterBotMainThreadId(created.id);
    const bot = yield* store.update(created.id, { mainThreadId: main });
    const memory = yield* store.readMemory(bot.id, "MEMORY.md");
    yield* store.writeMemory(bot.id, {
      path: memory.file.path,
      expectedSha256: memory.file.sha256,
      content: "remember this",
    });
    const archivedAt = "2026-12-01T01:00:00.000Z";
    yield* store.update(bot.id, { enabled: false, archivedAt });
    expect(
      (yield* Effect.flip(store.create({ ...scout, handle: bot.handle }, "user"))).reason,
    ).toBe("conflict");
    const namesake = yield* store.create(scout, "user");
    expect(namesake.handle).not.toBe(bot.handle);
    const reloaded = yield* Store.make;
    const attempts = yield* Effect.all(
      [
        Effect.result(reloaded.restore(bot.id, archivedAt)),
        Effect.result(reloaded.restore(bot.id, archivedAt)),
      ],
      { concurrency: "unbounded" },
    );
    expect(attempts.map((r) => (r._tag === "Failure" ? r.failure.reason : "ok")).sort()).toEqual([
      "conflict",
      "ok",
    ]);
    const reopened = yield* Store.make;
    expect(yield* reopened.get(bot.id)).toEqual({
      ...bot,
      enabled: false,
      lastRestore: { archivedAt, awaitingResume: true },
    });
    expect(yield* reopened.get(namesake.id)).toEqual(namesake);
    expect((yield* reopened.readMemory(bot.id, "MEMORY.md")).content).toBe("remember this");
    const preflight = yield* makeTurnPreflight.pipe(
      Effect.provideService(Store.MatterBotStore, reopened),
    );
    const turn = yield* makeTurnContext.pipe(Effect.provideService(Store.MatterBotStore, reopened));
    const lineage = { parentThreadId: null, relationshipToParent: null, rootThreadId: main };
    const ordinary = turn({ ...liveThreadShell(main), projectId }, RunId.make("ordinary"));
    const child = preflight({
      ...liveThreadShell(ThreadId.make("child")),
      projectId,
      lineage: { ...lineage, parentThreadId: main, relationshipToParent: "subagent" },
    });
    expect((yield* Effect.flip(child)).reason).toBe("disabled");
    // Opening the full chat while the add-on is off must not turn it into an ordinary agent.
    expect((yield* Effect.flip(ordinary)).reason).toBe("disabled");
    yield* (yield* Addons.AddonConfigService).setEnabled({ id: "matter-bots", enabled: true });
    expect((yield* Effect.flip(ordinary)).reason).toBe("disabled");
    expect((yield* Effect.flip(child)).reason).toBe("disabled");
    expect((yield* Effect.flip(reopened.update(bot.id, { enabled: true }, bot))).reason).toBe(
      "conflict",
    );
    yield* reopened.update(bot.id, { enabled: true });
    yield* child;
    expect((yield* ordinary)[0]?.text).toContain("remember this");
    const topic = {
      ...liveThreadShell(matterBotTopicThreadId("19cb4c20-876a-4bbd-a64f-3c5a679ca9e1")),
      projectId,
      lineage,
    };
    yield* preflight(topic);
    const moved = { ...topic, projectId: ProjectId.make("other-project") };
    expect(yield* Effect.result(preflight(moved))).toMatchObject({
      _tag: "Failure",
      failure: { reason: "thread" },
    });
    expect((yield* Effect.flip(turn(moved, RunId.make("moved")))).reason).toBe("thread");
    expect((yield* turn(topic, RunId.make("restored")))[0]?.text).toContain("remember this");
    const room = {
      ...topic,
      id: matterRoomThreadId("bb405b30-ba61-4401-93da-df015df80dbb", bot.id),
    };
    yield* preflight(room);
    for (const invalid of [
      { ...room, id: ThreadId.make(`${room.id}-broken`) },
      { ...room, lineage: { ...lineage, rootThreadId: room.id } },
      { ...room, id: matterRoomThreadId("bb405b30-ba61-4401-93da-df015df80dbb", namesake.id) },
      { ...room, lineage: { ...lineage, parentThreadId: main } },
      { ...room, projectId: moved.projectId },
    ]) {
      expect((yield* Effect.flip(preflight(invalid))).reason).toBe("thread");
      expect((yield* Effect.flip(turn(invalid, RunId.make("invalid")))).reason).toBe("thread");
    }
    const paused = yield* reopened.update(bot.id, { enabled: false });
    expect((yield* Effect.flip(preflight(room))).reason).toBe("disabled");
    expect((yield* Effect.flip(turn(room, RunId.make("paused")))).reason).toBe("disabled");
    expect(paused.lastRestore).toEqual({ archivedAt, awaitingResume: false });
    const again = yield* reopened.update(bot.id, { enabled: false, archivedAt });
    expect(again.archivedAt).not.toBe(archivedAt);
    expect((yield* Effect.flip(reopened.restore(bot.id, archivedAt))).reason).toBe("conflict");
    expect(yield* reopened.list()).toEqual([namesake]);
    yield* reopened.restore(bot.id, again.archivedAt!);
    expect((yield* reopened.get(bot.id)).enabled).toBe(false);
  }).pipe(Effect.provide(deps)),
);

it.effect(
  "supplies bounded bot memory on start, resume and compact for descendants, and never reads bot files while off",
  () =>
    Effect.gen(function* () {
      const context = yield* makeTurnContext;
      const id = ThreadId.make("child");
      const root = ThreadId.make("scout-thread");
      const thread = {
        ...liveThreadShell(id),
        projectId: ProjectId.make("scout-project"),
        lineage: {
          parentThreadId: ThreadId.make("parent"),
          rootThreadId: root,
          relationshipToParent: "subagent" as const,
        },
      };
      const runId = RunId.make("run");
      expect(yield* context(thread, runId)).toEqual([]);
      const config = yield* Config.ServerConfig;
      expect(yield* Effect.promise(() => NodeFSP.readdir(config.stateDir))).not.toContain(
        "matter-bots",
      );
      const store = yield* Store.MatterBotStore;
      const bot = yield* store.create(
        { ...scout, rolePrompt: "Review ".repeat(500).trim() },
        "user",
      );
      yield* store.update(bot.id, { mainThreadId: root });
      const addons = yield* Addons.AddonConfigService;
      yield* addons.setEnabled({ id: "matter-bots", enabled: true });
      const file = (yield* store.readMemory(bot.id, "MEMORY.md")).file;
      yield* store.writeMemory(bot.id, {
        path: file.path,
        expectedSha256: file.sha256,
        content: "🛠".repeat(10000),
      });
      yield* store.writeMemory(bot.id, {
        path: "topics/hosting.md",
        expectedSha256: null,
        content: "host",
      });
      for (let i = 0; i < 10; i++) {
        yield* store.writeMemory(bot.id, {
          path: `topics/notes-${i}-${"x".repeat(110)}.md`,
          expectedSha256: null,
          content: "archive",
        });
      }
      yield* store.appendJournal(bot.id, "2026-12-06", "run:1", "界".repeat(600) + "Latest result");
      const entries = yield* context(thread, runId);
      const guidance = entries.map((entry) => entry.text);
      for (const text of guidance) {
        expect(Buffer.byteLength(text)).toBeLessThanOrEqual(
          CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES,
        );
      }
      const combined = guidance.join("\n");
      expect(combined).toMatch(
        /Scout \(@scout\).*# Scout.*🛠.*topics\/hosting\.md.*journal\/2026-12-06\.md.*Latest result/su,
      );
      expect(Buffer.byteLength(combined)).toBeLessThanOrEqual(12288);
      expect(combined).not.toContain("�");
      expect(combined.match(/🛠/gu)).toHaveLength(1100);
      expect(
        yield* context({ ...thread, lineage: { ...thread.lineage, rootThreadId: id } }, runId),
      ).toEqual([]);
      const sql = yield* SqlClient.SqlClient;
      yield* sql`CREATE TABLE orchestration_v2_projection_runs(run_id TEXT PRIMARY KEY, requested_at TEXT, completed_at TEXT)`;
      yield* sql`INSERT INTO orchestration_v2_projection_runs VALUES ('source', '2026-12-06T23:59:00.000Z', '2026-12-06T23:59:59.000Z')`;
      yield* store.appendJournal(bot.id, "2026-12-07", "run:2", "After midnight");
      const upkeepId = MessageId.make(`matter-bot:${bot.id}:upkeep:source`);
      const main = {
        ...liveThreadShell(root),
        projectId: thread.projectId,
        lineage: { rootThreadId: root, parentThreadId: null, relationshipToParent: null },
      };
      const queued = yield* context(main, runId, upkeepId, {
        id: upkeepId,
        text: MATTER_BOT_UPKEEP_PROMPT,
      });
      const notes = queued.map((entry) => entry.text);
      for (const text of notes) {
        expect(Buffer.byteLength(text)).toBeLessThanOrEqual(
          CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES,
        );
      }
      expect(Buffer.byteLength(notes.join("\n"))).toBeLessThanOrEqual(12288);
      const journal = notes.find((text) => text.includes("journal/2026-12-06.md"));
      expect(journal).toContain("matter_bot_memory_read");
      expect(journal).toContain("matter_bot_memory_write");
      expect(journal).toContain("expectedSha256");
      expect(notes.join("\n")).not.toContain("After midnight");
      const child = yield* context(thread, runId, upkeepId);
      const childText = child.map((entry) => entry.text).join("\n");
      expect(childText).toContain("After midnight");
      expect(childText).not.toContain("matter_bot_memory_write");
      const seen: string[][] = [];
      const injected: string[] = [];
      const record = (input: Pick<ProviderAdapter.ProviderAdapterV2TurnInput, "appContext">) =>
        Effect.sync(() => {
          seen.push((input.appContext ?? []).map((e) => e.key));
        });
      const session = withBotContext(
        {
          driver: "codex",
          injectHistory: ({ context }: ProviderAdapter.ProviderAdapterV2HistoricalContext) =>
            Effect.sync(() => {
              injected.push(context);
              return true;
            }),
          startTurn: record,
          resumeTurn: record,
          compactThread: record,
        } as unknown as ProviderAdapter.ProviderAdapterV2SessionRuntime,
        entries,
      );
      const input = {
        appContext: [{ key: "other", text: "other context" }],
      } as unknown as ProviderAdapter.ProviderAdapterV2TurnInput;
      yield* session.startTurn(input);
      yield* session.resumeTurn!({ ...input, messageId: MessageId.make("resume") });
      yield* session.compactThread!(input);
      expect(injected).toEqual([combined]);
      expect(botCompactCommand([...entries, ...input.appContext!])).toBe(
        "/compact " + guidance.join(" "),
      );
      expect(nativeBotNotes(input.appContext)).toEqual([]);
      const expectedKeys = [...entries.map((entry) => entry.key), "other"];
      expect(seen).toEqual([expectedKeys, expectedKeys, expectedKeys]);
    }).pipe(
      Effect.provide(
        Layer.merge(deps, Database.layer).pipe(
          Layer.provideMerge(NodeSqliteClient.layer({ filename: ":memory:" })),
        ),
      ),
    ),
);
