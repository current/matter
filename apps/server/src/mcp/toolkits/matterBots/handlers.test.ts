import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  ProviderInstanceId,
  ThreadId,
  MatterBotArtifact,
  MatterBotCreateRequest,
  type MatterBot,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Config from "../../../config.ts";
import { BotComputer } from "../../../matter/bots/computer/BotComputer.ts";
import * as Artifacts from "../../../matter/bots/artifacts/MatterBotArtifacts.ts";
import * as Service from "../../../matter/bots/MatterBotService.ts";
import * as Store from "../../../matter/bots/MatterBotStore.ts";
import * as Threads from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Sqlite from "../../../persistence/Sqlite.ts";
import * as Tasks from "../../../scheduledTasks/ScheduledTaskService.ts";
import * as Invocation from "../../McpInvocationContext.ts";
import * as Access from "../../McpToolAccess.ts";
import { liveThreadShell, liveThreadsLayer } from "../../McpToolAccess.testkit.ts";
import * as Handlers from "./handlers.ts";
import { DesktopToolkit, MatterBotsToolkit } from "./tools.ts";

const decodeCreate = Schema.decodeEffect(MatterBotCreateRequest);
const decodeArtifact = Schema.decodeUnknownEffect(Schema.Struct({ artifact: MatterBotArtifact }));
const scope = Invocation.McpInvocationContext.of({
  environmentId: EnvironmentId.make("host"),
  capabilities: new Set(["orchestration"]),
  issuedAt: 0,
  requestNamespace: "test",
  client: undefined,
  thread: {
    threadId: ThreadId.make("caller"),
    providerSessionId: "session",
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
});
it.effect(
  "only a bot-owned caller reads and writes its memory and Hatch still requires a grant and human approval",
  () =>
    Effect.gen(function* () {
      const input = yield* decodeCreate({
        name: "Scout",
        avatar: { kind: "mascot", shape: 1, color: "cyan" },
        rolePrompt: "Inspect releases",
        providerInstanceId: "codex",
        model: "test",
      });
      let owner: MatterBot | null = null,
        enabled = true;
      const layers = Layer.mergeAll(
        Layer.mock(Threads.ThreadManagementService)({
          getThreadShell: (threadId) =>
            Effect.succeed(liveThreadShell(threadId, { runtimeMode: "approval-required" })),
        }),
        Layer.succeed(Invocation.McpInvocationContext, scope),
        Store.layer.pipe(
          Layer.provide(Config.layerTest(process.cwd(), { prefix: "matter-bot-mcp-" })),
          Layer.provide(NodeServices.layer),
        ),
        Layer.mock(Tasks.ScheduledTaskService)({
          upsert: () => Effect.die("A routine was saved without approval."),
        }),
        Layer.mock(Service.MatterBotService)({
          botForThread: () => Effect.succeed(owner),
          searchMemory: (bot) =>
            Effect.succeed([
              { source: "MEMORY.md", part: 0, version: "v", snippet: bot.id, link: "/memory" },
            ]),
          requireEnabled: Effect.suspend(() =>
            enabled ? Effect.void : Effect.fail(new Store.MatterBotError({ reason: "disabled" })),
          ),
        }),
      );
      yield* Effect.gen(function* () {
        const toolkit = yield* MatterBotsToolkit;
        const store = yield* Store.MatterBotStore;
        const bot = yield* store.create(input, "user");
        const { file } = yield* store.readMemory(bot.id, "MEMORY.md");
        const deps = yield* Effect.context<
          | Store.MatterBotStore
          | Service.MatterBotService
          | Invocation.McpInvocationContext
          | Threads.ThreadManagementService
          | Tasks.ScheduledTaskService
        >();
        const read = toolkit.handle("matter_bot_memory_read", { path: "MEMORY.md" }).pipe(
          Stream.unwrap,
          Stream.runCollect,
          Effect.map((parts) => parts.at(-1)?.result),
          Effect.provide(deps),
        );
        const write = toolkit
          .handle("matter_bot_memory_write", {
            path: "MEMORY.md",
            expectedSha256: file.sha256,
            content: "ok",
          })
          .pipe(
            Stream.unwrap,
            Stream.runCollect,
            Effect.map((parts) => parts.at(-1)?.result),
            Effect.provide(deps),
          );
        const search = toolkit.handle("matter_bot_memory_search", { query: "release" }).pipe(
          Stream.unwrap,
          Stream.runCollect,
          Effect.map((parts) => parts.at(-1)?.result),
          Effect.provide(deps),
        );
        expect(yield* search).toMatchObject({ code: "capability_denied" });
        expect(yield* read).toMatchObject({ code: "capability_denied" });
        expect(yield* write).toMatchObject({ code: "capability_denied" });
        owner = bot;
        expect(yield* write).toMatchObject({ path: file.path, bytes: 2 });
        expect(yield* read).toMatchObject({ content: "ok" });
        expect(yield* write).toMatchObject({
          code: "invalid_request",
          message: "Matter Bot: conflict.",
        });
        expect(yield* search).toMatchObject({ hits: [{ snippet: bot.id }] });
        const hatch = toolkit.handle("matter_bot_create", input).pipe(
          Stream.unwrap,
          Stream.runCollect,
          Effect.map((parts) => parts.at(-1)?.result),
          Effect.provide(deps),
        );
        expect(yield* hatch).toMatchObject({
          code: "capability_denied",
          message: expect.stringContaining("createBots"),
        });
        owner = { ...owner, grants: { ...owner.grants, createBots: true } };
        expect(yield* hatch).toMatchObject({
          code: "capability_denied",
          message: expect.stringContaining("approval"),
        });
        // A routine proposal saves nothing until the user approves it.
        const routine = toolkit
          .handle("matter_bot_routine_create", {
            title: "Watch releases",
            prompt: "Sum up what changed.",
            schedule: { type: "interval", everyMs: 30 * 60_000 },
            matterTrigger: {
              type: "watch",
              url: "https://example.com/releases",
              extract: { kind: "page" },
            },
          })
          .pipe(
            Stream.unwrap,
            Stream.runCollect,
            Effect.map((parts) => parts.at(-1)?.result),
            Effect.provide(deps),
          );
        expect(yield* routine).toMatchObject({
          code: "capability_denied",
          message: expect.stringContaining("approval"),
        });
        enabled = false;
        expect(yield* read).toMatchObject({ code: "provider_unavailable" });
        expect(yield* write).toMatchObject({ code: "provider_unavailable" });
      }).pipe(
        Effect.provide(Access.HandlersLayer.layer(Handlers.layer).pipe(Layer.provideMerge(layers))),
      );
    }),
);

it.effect("removes native tools from discovery as soon as the host disables the add-on", () =>
  Effect.gen(function* () {
    let enabled = false;
    const visible = Handlers.toolVisible({
      isEnabled: (id) => Effect.sync(() => id === "matter-bots" && enabled),
    });
    expect(yield* visible()).toBe(false);
    enabled = true;
    expect(yield* visible()).toBe(true);
    enabled = false;
    expect(yield* visible()).toBe(false);
  }),
);

it.effect("checks ownership and both computer grants on every desktop call", () =>
  Effect.gen(function* () {
    let owner: MatterBot | null = null;
    const calls: string[] = [];
    const layer = Access.HandlersLayer.layer(Handlers.desktopLayer).pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          liveThreadsLayer,
          Store.layer.pipe(
            Layer.provide(Config.layerTest(process.cwd(), { prefix: "matter-bot-desktop-mcp-" })),
            Layer.provide(NodeServices.layer),
          ),
          Layer.mock(Service.MatterBotService)({
            requireEnabled: Effect.void,
            botForThread: () => Effect.succeed(owner),
            desktopAppsAvailable: Effect.succeed(true),
          }),
          Layer.mock(BotComputer)({
            mode: "desktop",
            status: () => ({ mode: "desktop", awake: true, viewers: 0, appsOpen: false }),
            focus: () => undefined,
            desktopAction: (bot) =>
              Effect.sync(() => {
                calls.push(bot.id);
                return {
                  programs: ["editor" as const],
                  screenshot: {
                    data: "image",
                    mimeType: "image/png" as const,
                    width: 1280,
                    height: 800,
                  },
                };
              }),
          }),
          Layer.succeed(Invocation.McpInvocationContext, scope),
        ),
      ),
    );
    yield* Effect.gen(function* () {
      const tools = yield* DesktopToolkit;
      const service = yield* Service.MatterBotService;
      const visible = Handlers.activeBot(service).pipe(
        Effect.flatMap((bot) => Handlers.canUseDesktop(service, bot)),
      );
      const view = tools.handle("matter_bot_desktop", { action: { type: "view" } }).pipe(
        Stream.unwrap,
        Stream.runCollect,
        Effect.map((parts) => parts.at(-1)?.result),
      );
      const store = yield* Store.MatterBotStore;
      const input = yield* decodeCreate({
        name: "Elm",
        avatar: { kind: "mascot", shape: 1, color: "cyan" },
        rolePrompt: "Test",
        providerInstanceId: "codex",
        model: "test",
      });
      const bot = yield* store.create(input, "user");
      expect(yield* visible).toBe(false);
      expect(yield* Effect.isFailure(view)).toBe(true);
      owner = { ...bot, grants: { ...bot.grants, browser: true } };
      expect(yield* visible).toBe(false);
      expect(yield* Effect.isFailure(view)).toBe(true);
      owner = { ...owner, grants: { ...owner.grants, desktopApps: true } };
      expect(yield* visible).toBe(true);
      expect(yield* view).toMatchObject({ programs: ["editor"] });
      owner = { ...owner, grants: { ...owner.grants, browser: false } };
      expect(yield* visible).toBe(false);
      expect(yield* Effect.isFailure(view)).toBe(true);
      expect(calls).toEqual([bot.id]);
    }).pipe(Effect.provide(layer));
  }),
);

it.effect("binds each artifact call to the live owner, including edits after a bot change", () =>
  Effect.gen(function* () {
    let owner: MatterBot | null = null;
    const layer = Access.HandlersLayer.layer(Handlers.layer).pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          Artifacts.layer.pipe(Layer.provide(Sqlite.layerMemory)),
          liveThreadsLayer,
          Layer.mock(Store.MatterBotStore)({}),
          Layer.mock(Service.MatterBotService)({
            requireEnabled: Effect.void,
            botForThread: () => Effect.succeed(owner),
          }),
          Layer.succeed(Invocation.McpInvocationContext, scope),
        ),
      ),
    );
    yield* Effect.gen(function* () {
      const tools = yield* MatterBotsToolkit;
      const call = (
        name: Extract<keyof typeof MatterBotsToolkit.tools, `matter_bot_artifact_${string}`>,
        args: Schema.Json,
      ) =>
        tools.handle(name, args).pipe(
          Stream.unwrap,
          Stream.runCollect,
          Effect.map((parts) => parts.at(-1)?.result),
        );
      const create = call("matter_bot_artifact_create", {
        title: "Chart",
        kind: "react",
        content: "<Chart />",
        botId: "other",
      });
      expect(yield* create).toMatchObject({ code: "capability_denied" });
      owner = { id: "scout", enabled: true, archivedAt: null } as MatterBot;
      const { artifact } = yield* decodeArtifact(yield* create);
      expect(artifact).toMatchObject({ botId: "scout", version: 1 });
      const read = call("matter_bot_artifact_read", { artifactId: artifact.id });
      const update = call("matter_bot_artifact_update", {
        artifactId: artifact.id,
        title: "Chart",
        content: "<Plot />",
        expectedVersion: 1,
      });
      owner = { ...owner, enabled: false };
      expect(yield* update).toMatchObject({ code: "capability_denied" });
      owner = { ...owner, enabled: true, id: "other" };
      expect(yield* call("matter_bot_artifact_list", {})).toEqual({ artifacts: [] });
      expect(yield* read).toMatchObject({ code: "invalid_request" });
      expect(yield* update).toMatchObject({ code: "invalid_request" });
      owner = { ...owner, id: "scout" };
      expect(yield* update).toMatchObject({ artifact: { id: artifact.id, version: 2 } });
      expect(yield* update).toMatchObject({ message: "Matter Bot: conflict." });
      const library = yield* Artifacts.MatterBotArtifacts;
      expect((yield* library.listWithTurns("scout"))[0]?.turns).toEqual([
        { runId: "run:mcp-test", version: 2, title: "Chart", excerpt: "" },
      ]);
      expect(yield* library.listWithTurns("other")).toEqual([]);
      expect(yield* read).toMatchObject({ artifact: { content: "<Plot />" } });
      expect(
        yield* call("matter_bot_artifact_read", { artifactId: artifact.id, version: 1 }),
      ).toMatchObject({ artifact: { content: "<Chart />" } });
    }).pipe(Effect.provide(layer));
  }),
);
