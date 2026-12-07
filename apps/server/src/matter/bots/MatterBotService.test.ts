import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type MatterBotCreateRequest,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Addons from "../../bots/AddonConfigService.ts";
import * as Config from "../../config.ts";
import { idleThreadProjection, liveThreadShell } from "../../mcp/McpToolAccess.testkit.ts";
import * as Launch from "../../orchestration-v2/ThreadLaunchService.ts";
import * as Threads from "../../orchestration-v2/ThreadManagementService.ts";
import * as Folders from "../../project/ManagedProjectFolders.ts";
import * as Bots from "./MatterBotService.ts";

it.effect(
  "creates one canonical thread, resolves its descendants and reuses the same message receipt on retry",
  () =>
    Effect.gen(function* () {
      const launched: Launch.ThreadLaunchInput[] = [];
      const sent: Threads.ThreadManagementSendInput[] = [];
      const child = ThreadId.make("child");
      const projectId = ProjectId.make("vm");
      const deps = Layer.mergeAll(
        Addons.layer,
        Layer.mock(Folders.ManagedProjectFolders)({
          namedProjectsRoot: "/projects",
          ensureScratchProject: Effect.succeed({ projectId }),
        }),
        Layer.mock(Launch.ThreadLaunchService)({
          launch: (input) =>
            Effect.sync(() => {
              launched.push(input);
              const threadId = input.threadId!;
              return {
                threadId,
                projection: idleThreadProjection(liveThreadShell(threadId)),
                resumed: false,
              };
            }),
        }),
        Layer.mock(Threads.ThreadManagementService)({
          getThreadShell: (id) => {
            const shell = liveThreadShell(id);
            return Effect.succeed({
              ...shell,
              projectId,
              lineage:
                id === child
                  ? {
                      ...shell.lineage,
                      rootThreadId: launched[0]!.threadId!,
                      parentThreadId: ThreadId.make("parent"),
                    }
                  : shell.lineage,
            });
          },
          sendToThread: (input) =>
            Effect.sync(() => {
              sent.push(input);
              return {
                delivery: "started",
                message: { id: input.messageId },
              } as Threads.ThreadManagementSendResult;
            }),
        }),
      );
      const services = Bots.layer.pipe(
        Layer.provideMerge(deps),
        Layer.provide(Config.layerTest(process.cwd(), { prefix: "matter-bot-thread-" })),
        Layer.provide(NodeServices.layer),
        Layer.provide(NodeSqliteClient.layer({ filename: ":memory:" })),
      );
      yield* Effect.gen(function* () {
        const bots = yield* Bots.MatterBotService;
        const input: MatterBotCreateRequest = {
          name: "Scout",
          rolePrompt: "Review releases",
          avatar: { kind: "mascot", shape: 2, color: "cyan" },
          providerInstanceId: ProviderInstanceId.make("codex"),
          model: "test",
        };
        expect((yield* Effect.flip(bots.create(input))).reason).toBe("disabled");
        expect(launched).toEqual([]);
        yield* (yield* Addons.AddonConfigService).setEnabled({ id: "matter-bots", enabled: true });
        const bot = yield* bots.create(input);
        expect(yield* bots.ensureMainThread(bot.id)).toBe(bot.mainThreadId);
        expect(launched).toHaveLength(1);
        expect(launched[0]).toMatchObject({
          projectId,
          title: "Scout",
          modelSelection: { instanceId: "codex", model: "test" },
        });
        expect((yield* bots.botForThread(child))?.id).toBe(bot.id);
        expect(yield* bots.botForThread(ThreadId.make("unrelated"))).toBeNull();
        for (let i = 0; i < 2; i++)
          yield* bots.message(
            bot.id,
            "review",
            { threadId: child, label: "@reviewer" },
            "client-retry",
          );
        expect(sent[0]).toMatchObject({
          threadId: bot.mainThreadId,
          projectId,
          text: "From @reviewer\n\nreview",
        });
        expect(sent[1]).toEqual(sent[0]);
        expect(yield* bots.retired()).toEqual([]);
        yield* bots.archive(bot.id);
        expect((yield* Effect.flip(bots.message(bot.id, "hi", "user"))).reason).toBe("not_found");
        expect(yield* bots.list()).toEqual([]);
        expect((yield* bots.retired()).map((retired) => retired.name)).toEqual([bot.name]);
      }).pipe(Effect.provide(services));
    }),
);

it.effect("removes a bot whose chat failed to launch, so no bot is left without one", () =>
  Effect.gen(function* () {
    const projectId = ProjectId.make("vm");
    const deps = Layer.mergeAll(
      Addons.layer,
      Layer.mock(Folders.ManagedProjectFolders)({
        namedProjectsRoot: "/projects",
        ensureScratchProject: Effect.succeed({ projectId }),
      }),
      Layer.mock(Launch.ThreadLaunchService)({
        launch: (input) =>
          Effect.fail(
            new Launch.ThreadLaunchError({
              operation: "create-thread",
              commandId: input.commandId,
              projectId: input.projectId,
              cause: new Error("offline"),
            }),
          ),
      }),
      Layer.mock(Threads.ThreadManagementService)({}),
    );
    const services = Bots.layer.pipe(
      Layer.provideMerge(deps),
      Layer.provide(Config.layerTest(process.cwd(), { prefix: "matter-bot-rollback-" })),
      Layer.provide(NodeServices.layer),
      Layer.provide(NodeSqliteClient.layer({ filename: ":memory:" })),
    );
    yield* Effect.gen(function* () {
      yield* (yield* Addons.AddonConfigService).setEnabled({ id: "matter-bots", enabled: true });
      const bots = yield* Bots.MatterBotService;
      const input: MatterBotCreateRequest = {
        name: "Scout",
        rolePrompt: "Review releases",
        avatar: { kind: "mascot", shape: 2, color: "cyan" },
        providerInstanceId: ProviderInstanceId.make("codex"),
        model: "test",
      };
      expect((yield* Effect.flip(bots.create(input))).reason).toBe("thread");
      expect(yield* bots.list()).toEqual([]);
    }).pipe(Effect.provide(services));
  }),
);
