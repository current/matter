import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  EventId,
  MessageId,
  NodeId,
  ProviderThreadId,
  RunAttemptId,
  RunId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { MatterBotArtifact } from "@t3tools/contracts/matterBotArtifacts";
import { type MatterBotRoom, matterRoomThreadId } from "@t3tools/contracts/matterBotRooms";
import {
  type MatterBot,
  type MatterBotAssignment,
  MatterBotCreateRequest,
  matterBotMainThreadId,
  matterBotTopicThreadId,
} from "@t3tools/contracts/matterNativeBots";
import type {
  OrchestrationV2StoredEvent,
  OrchestrationV2Run,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as Sessions from "@t3tools/provider-core/server/McpProviderSessions";
import type * as McpSchema from "effect/ai/McpSchema";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Config from "../../../config.ts";
import { BotComputer } from "../../../matter/bots/computer/BotComputer.ts";
import * as Artifacts from "../../../matter/bots/artifacts/MatterBotArtifacts.ts";
import type { MatterBotRooms } from "../../../matter/bots/MatterBotRooms.ts";
import * as Service from "../../../matter/bots/MatterBotService.ts";
import * as Store from "../../../matter/bots/MatterBotStore.ts";
import * as EventSink from "../../../orchestration-v2/EventSink.ts";
import * as Threads from "../../../orchestration-v2/ThreadManagementService.ts";
import { ProjectService } from "../../../project/ProjectService.ts";
import * as Sqlite from "../../../persistence/Sqlite.ts";
import { PreviewBrowser } from "../../../preview/PreviewBrowser.ts";
import * as Cards from "../../../matter/bots/cards/MatterBotCardService.ts";
import { McpClientInput } from "../../McpClientInput.ts";
import * as Invocation from "../../McpInvocationContext.ts";
import * as Access from "../../McpToolAccess.ts";
import {
  idleThreadProjection,
  liveThreadShell,
  liveThreadsLayer,
} from "../../McpToolAccess.testkit.ts";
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
  "only a bot-owned caller reads and writes its memory, and Hatch and routines only propose a confirm card",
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
      const created: Cards.CardCreateInput[] = [];
      const updates: unknown[] = [];
      let tainted = false;
      let confirm: Cards.CardEffectHandler | undefined;
      const layers = Layer.mergeAll(
        Layer.mock(Threads.ThreadManagementService)({
          getThreadShell: (threadId) =>
            Effect.succeed(
              liveThreadShell(threadId, {
                runtimeMode: "auto",
                activeRunId: RunId.make("active"),
              }),
            ),
          getProjectThreadRecords: () =>
            Effect.succeed({
              runs: [{ id: "active", threadId: "caller", trigger: "routine" }],
            } as never),
        }),
        Layer.succeed(Invocation.McpInvocationContext, scope),
        Store.layer.pipe(
          Layer.provide(Sqlite.layerMemory),
          Layer.provide(Config.layerTest(process.cwd(), { prefix: "matter-bot-mcp-" })),
          Layer.provide(NodeServices.layer),
        ),
        // Proposals only post a card: no routine or bot service is reachable from the tool.
        Layer.mock(Cards.MatterBotCardService)({
          registerEffect: (type, handler) =>
            Effect.sync(() => {
              if (type === "memory_write") confirm = handler;
            }),
          create: (card) =>
            Effect.sync(() => {
              created.push(card);
              return {
                id: `mbc_00000000000${created.length}`,
                kind: "confirm",
                revision: 1,
              } as never;
            }),
        }),
        Layer.mock(Service.MatterBotService)({
          update: (id, patch) =>
            Effect.sync(() => {
              updates.push({ id, patch });
              return owner!;
            }),
          hasOutsideContent: () => Effect.succeed(tainted),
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

        const deps = yield* Effect.context<
          | Store.MatterBotStore
          | Service.MatterBotService
          | Invocation.McpInvocationContext
          | Threads.ThreadManagementService
          | Cards.MatterBotCardService
        >();
        const read = toolkit.handle("matter_bot_memory_read", { path: "MEMORY.md" }).pipe(
          Stream.unwrap,
          Stream.runCollect,
          Effect.map((parts) => parts.at(-1)?.result),
          Effect.provide(deps),
        );
        const write = toolkit
          .handle("matter_bot_remember", {
            path: "MEMORY.md",
            operations: [{ action: "add", content: "ok" }],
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
        const message = toolkit
          .handle("matter_bot_message_user", { message: "Checking that now" })
          .pipe(
            Stream.unwrap,
            Stream.runCollect,
            Effect.map((parts) => parts.at(-1)?.result),
            Effect.provide(deps),
          );
        expect(yield* message).toMatchObject({ code: "capability_denied" });
        owner = bot;
        expect(yield* message).toMatchObject({ sentMessage: "Checking that now" });
        const profile = {
          description: "Release notes",
          replyMode: "messages" as const,
          dailyCheckIns: false,
        };
        yield* toolkit
          .handle("matter_bot_update", profile)
          .pipe(Stream.unwrap, Stream.runDrain, Effect.provide(deps));
        expect(updates).toEqual([]);
        expect(yield* write).toMatchObject({ ok: true });
        expect(yield* read).toMatchObject({ content: expect.stringContaining("ok (saved") });
        expect(yield* write).toMatchObject({ ok: true, alreadySaved: ["ok"] });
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
        expect(yield* hatch).toMatchObject({ status: "confirm_card", cardId: "mbc_000000000001" });
        expect(created[0]?.effect).toMatchObject({
          type: "bot_create",
          input: { environmentId: "host", threadId: "caller", request: { name: "Scout" } },
        });
        // A routine proposal saves nothing until the user confirms its card.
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
          status: "confirm_card",
          cardId: "mbc_000000000002",
        });
        expect(created[1]?.effect).toMatchObject({
          type: "routine_create",
          input: {
            key: expect.stringMatching(/^[0-9a-f]{32}$/),
            request: { title: "Watch releases" },
          },
        });
        expect(created[1]?.content).toMatchObject({
          kind: "confirm",
          payload: {
            preview: expect.arrayContaining([{ label: "Schedule", value: "Every 30 min" }]),
          },
        });
        tainted = true;
        const proposed = yield* toolkit
          .handle("matter_bot_remember", {
            operations: [{ action: "add", content: "outside claim" }],
          })
          .pipe(
            Stream.unwrap,
            Stream.runCollect,
            Effect.map((parts) => parts.at(-1)?.result),
            Effect.provide(deps),
          );
        expect(proposed).toMatchObject({ status: "confirm_card" });
        expect(created[2]?.effect).toMatchObject({
          type: "memory_write",
          input: { operations: [{ action: "add", content: "outside claim" }] },
        });
        expect((yield* store.readMemory(bot.id, "MEMORY.md")).content).not.toContain(
          "outside claim",
        );
        const reviewed: Parameters<Cards.CardEffectHandler>[1] = {
          ...created[2]!.content,
          id: "mbc_000000000003",
          state: "open",
          title: null,
          result: null,
          origin: "chat",
          editedBy: "bot",
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-01T00:00:00Z",
          expiresAt: null,
          botId: bot.id,
          threadId: ThreadId.make("caller"),
          runId: RunId.make("active"),
          revision: 1,
        };
        expect(
          yield* confirm!(created[2]?.effect?.input, reviewed, bot, {
            action: "confirm",
            expectedRevision: reviewed.revision,
            actionId: "save-memory",
          }),
        ).toBe("Memory saved.");
        expect((yield* store.readMemory(bot.id, "MEMORY.md")).content).toContain("outside claim");
        enabled = false;
        expect(yield* read).toMatchObject({ code: "provider_unavailable" });
        expect(yield* write).toMatchObject({ code: "provider_unavailable" });
      }).pipe(
        Effect.provide(
          Layer.merge(Handlers.memoryReview, Access.HandlersLayer.layer(Handlers.layer)).pipe(
            Layer.provideMerge(layers),
          ),
        ),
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
            stepRecorder: (_bot, _thread, _page, _kind, run) => run,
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
          Layer.mock(ProjectService)({ getById: () => Effect.succeedNone }),
          Config.layerTest(process.cwd(), { prefix: "matter-bot-artifacts-" }).pipe(
            Layer.provideMerge(NodeServices.layer),
          ),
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

      yield* library.setBotAccess("scout", artifact.id, {
        expectedVersion: 2,
        expectedAccessVersion: 0,
        botReadOnly: true,
      });
      expect(yield* call("matter_bot_artifact_list", {})).toMatchObject({
        artifacts: [{ id: artifact.id, botReadOnly: true }],
      });
      expect(yield* read).toMatchObject({ artifact: { botReadOnly: true, content: "<Plot />" } });
      expect(
        yield* call("matter_bot_artifact_update", {
          artifactId: artifact.id,
          title: "Revised",
          content: "<Changed />",
          expectedVersion: 2,
          botReadOnly: false,
        }),
      ).toMatchObject({ code: "capability_denied", message: expect.stringContaining("read-only") });
      expect(yield* read).toMatchObject({ artifact: { version: 2, content: "<Plot />" } });
    }).pipe(Effect.provide(layer));
  }),
);

const botId = "11111111-1111-4111-8111-111111111111";
const roomId = "55555555-5555-4555-8555-555555555555";
const siblingId = "66666666-6666-4666-8666-666666666666";
const botChat = Effect.fn("botChat")(function* (
  threadId = matterBotTopicThreadId("33333333-3333-4333-8333-333333333333"),
) {
  const targetBotId = "22222222-2222-4222-8222-222222222222";
  const main = matterBotMainThreadId(botId);
  const shell = liveThreadShell(threadId, {
    runtimeMode: "approval-required",
    activeRunId: RunId.make(`run:${threadId}`),
  });
  const providerThreadId = ProviderThreadId.make("provider:topic");
  const thread = { ...scope.thread!, threadId };
  const source = { environmentId: scope.environmentId, botId, threadId };
  const run: OrchestrationV2Run = {
    id: shell.activeRunId!,
    threadId,
    ordinal: 1,
    providerInstanceId: shell.providerInstanceId,
    modelSelection: shell.modelSelection,
    providerThreadId,
    userMessageId: MessageId.make("prompt"),
    rootNodeId: null,
    activeAttemptId: RunAttemptId.make("attempt"),
    status: "running",
    requestedAt: shell.createdAt,
    startedAt: shell.createdAt,
    completedAt: null,
    checkpointId: null,
    contextHandoffId: null,
  };
  const receipt: MatterBotAssignment = {
    id: "44444444-4444-4444-8444-444444444444",
    sourceThreadId: threadId,
    sourceRunId: run.id,
    sourceMessageId: run.userMessageId,
    botId: targetBotId,
    name: "Scout",
    handle: "scout",
    threadId: matterBotMainThreadId(targetBotId),
    messageId: MessageId.make("assignment"),
    status: "queued",
    answer: null,
    createdAt: "2026-12-12T12:00:00Z",
  };
  const sessions = yield* Sessions.McpProviderSessions.pipe(Effect.provide(Sessions.layer));
  const session = {
    ...thread,
    environmentId: scope.environmentId,
    botScoped: true,
    endpoint: "http://127.0.0.1",
    authorizationHeader: "test",
    browserToolsAvailable: false,
  };
  yield* sessions.set(session);
  const request = yield* Ref.make<McpSchema.InputRequired | undefined>(undefined);
  const state = {
    source: "web" as "web" | "mobile" | "server" | "mcp",
    tainted: false,
    run,
    rooms: [roomId, siblingId].map((id): MatterBotRoom => ({
      id,
      memberIds: [botId, targetBotId],
      title: id,
      state: "running",
      maxMessages: 10,
      maxRounds: 3,
      used: 0,
      inFlight: 1,
      held: 0,
      lastSeq: 1,
      lastMessageAt: null,
      lastMessagePreview: null,
      createdAt: receipt.createdAt,
      archivedAt: null,
    })),
    caller: {
      ...shell,
      lineage: { ...shell.lineage, rootThreadId: main },
      activeProviderThreadId: providerThreadId,
    },
    target: liveThreadShell(receipt.threadId, { runtimeMode: "approval-required" }),
    owner: {
      id: botId,
      mainThreadId: main,
      projectId: shell.projectId,
      enabled: true,
      archivedAt: null,
      grants: { delegate: true, messageBots: true },
    } as MatterBot | null,
  };
  const writes: unknown[] = [];
  const reads: unknown[] = [];
  const rooms: Pick<MatterBotRooms, "roomsFor" | "read" | "post"> = {
    roomsFor: (id) => Effect.succeed(state.rooms.filter((room) => room.memberIds.includes(id))),
    read: (id, _after, _limit, viewer) => {
      const room = state.rooms.find((item) => item.id === id && item.memberIds.includes(viewer!));
      return room
        ? Effect.succeed({ room, messages: [] })
        : Effect.fail(new Store.MatterBotError({ reason: "forbidden" }));
    },
    post: (id) =>
      Effect.sync(() => {
        writes.push("post");
        return {
          id: "post",
          roomId: id,
          seq: 1,
          speaker: botId,
          text: "hello",
          parentId: null,
          recipients: [],
          createdAt: receipt.createdAt,
        };
      }),
  };
  const layer = Access.HandlersLayer.layer(Handlers.layer).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.succeed(Invocation.McpInvocationContext, { ...scope, thread }),
        Layer.succeed(McpClientInput, { request, sessions }),
        Layer.mock(Threads.ThreadManagementService)({
          getThreadShell: (id) => {
            if (id === threadId) return Effect.succeed(state.caller);
            if (id === main) return Effect.succeed(liveThreadShell(main));
            return Effect.succeed(id === receipt.threadId ? state.target : null);
          },
          getProjectThreadRecords: () =>
            Effect.succeed({
              ...idleThreadProjection(state.caller),
              runs: [state.run],
              messages: [
                {
                  id: state.run.userMessageId,
                  threadId,
                  runId: run.id,
                  nodeId: null,
                  role: "user" as const,
                  createdBy: "user" as const,
                  creationSource: state.source,
                  text: "Call yourself Atlas",
                  attachments: [],
                  streaming: false,
                  createdAt: shell.createdAt,
                  updatedAt: shell.createdAt,
                },
              ],
            }),
        }),
        Layer.mock(Store.MatterBotStore)({}),
        Layer.mock(Service.MatterBotService)({
          requireEnabled: Effect.void,
          botForThread: () => Effect.succeed(state.owner),
          hasOutsideContent: () => Effect.succeed(state.tainted),
          selfSettings: (id, patch, notify) =>
            Effect.sync(() => {
              writes.push({ id, patch, notify });
              return {
                name: patch.name ?? "Scout",
                instructions: patch.rolePrompt ?? "Help",
                description: "",
                replyMode: "messages" as const,
                dailyCheckIns: true,
                notifyOnFinish: notify ?? true,
              };
            }),
          history: () => Effect.succeed([]),
          rooms: Effect.succeed(rooms as MatterBotRooms),
          message: () =>
            Effect.sync(() => {
              writes.push("message");
              return { threadId: receipt.threadId, delivery: "started" as const };
            }),
          assignments: Effect.succeed({
            assign: (input) =>
              Effect.sync(() => {
                writes.push(input);
                return receipt;
              }),
            list: (input) =>
              Effect.sync(() => {
                reads.push(input);
                return [{ ...receipt, status: "completed" as const, answer: "Reviewed." }];
              }),
            isAssignedRun: (id, active) =>
              Effect.succeed(
                id === threadId &&
                  (active.userMessageId === receipt.messageId ||
                    active.restartContinuationOfRunId === RunId.make("original")),
              ),
          }),
        }),
      ),
    ),
  );
  const call = <Name extends keyof typeof MatterBotsToolkit.tools>(tool: Name, args: Schema.Json) =>
    Effect.gen(function* () {
      const tools = yield* MatterBotsToolkit;
      const parts = yield* tools.handle(tool, args).pipe(Stream.unwrap, Stream.runCollect);
      return parts.at(-1)?.result;
    }).pipe(Effect.provide(layer));
  const brief = { botId: targetBotId, text: "Review the release notes" };
  return {
    state,
    rooms,
    call,
    source,
    sessions,
    session,
    writes,
    reads,
    run,
    receipt,
    brief,
    assign: call("matter_bot_assign", brief),
    status: call("matter_bot_assignment_status", {
      assignmentId: receipt.id,
      threadId: main,
      botId: targetBotId,
      environmentId: "elsewhere",
    }),
    recent: call("matter_bot_assignment_status", {}),
    message: call("matter_bot_message", brief),
    post: call("matter_room_post", { roomId, text: "hello" }),
  };
});

it.effect("only owner turns can read history or edit the bot profile", () =>
  Effect.gen(function* () {
    const { state, call, run, writes } = yield* botChat();
    expect(yield* call("matter_bot_update_self", {})).toMatchObject({ name: "Scout" });
    expect(
      yield* call("matter_bot_update_self", {
        name: "Atlas",
        instructions: "Use Fahrenheit",
        notifyOnFinish: false,
      }),
    ).toMatchObject({ name: "Atlas", notifyOnFinish: false });
    expect(writes.at(-1)).toEqual({
      id: botId,
      patch: { name: "Atlas", rolePrompt: "Use Fahrenheit" },
      notify: false,
    });
    for (const tool of ["matter_bot_update_self", "matter_bot_update"] as const)
      expect(yield* call(tool, { dailyCheckIns: true })).toMatchObject({
        code: "capability_denied",
      });
    expect(yield* call("matter_bot_search_history", { query: "maple" })).toEqual({ hits: [] });
    expect(yield* call("matter_bot_read_history", { messageId: "hit" })).toEqual({ messages: [] });
    for (const patch of [
      { trigger: "webhook" as const },
      { trigger: "routine" as const },
      { outsideInput: true },
      { hiddenPrompt: true },
    ]) {
      state.run = { ...run, ...patch };
      expect(yield* call("matter_bot_update_self", { name: "Other" })).toMatchObject({
        code: "capability_denied",
      });
      expect(yield* call("matter_bot_search_history", { query: "maple" })).toMatchObject({
        code: "capability_denied",
      });
    }
    state.run = { ...run, userMessageId: MessageId.make(`matter-bot:${botId}:voice`) };
    state.source = "server";
    expect(yield* call("matter_bot_search_history", { query: "voice" })).toEqual({ hits: [] });
    state.source = "mcp";
    expect(yield* call("matter_bot_update_self", {})).toMatchObject({ code: "capability_denied" });
    state.source = "mobile";
    state.tainted = true;
    expect(yield* call("matter_bot_update_self", { name: "Other" })).toMatchObject({
      code: "capability_denied",
    });
    expect(writes).toHaveLength(2);
  }),
);

it.effect(
  "binds assignment receipts and reads to the active topic, its session and both grants",
  () =>
    Effect.gen(function* () {
      const chat = yield* botChat();
      const { state, source, run, receipt, brief, assign, status } = chat;
      const denied = { code: "capability_denied" };
      const owner = state.owner!;
      state.owner = null;
      expect(yield* assign).toMatchObject(denied);
      expect(yield* status).toMatchObject(denied);
      for (const grant of ["delegate", "messageBots"]) {
        state.owner = { ...owner, grants: { ...owner.grants, [grant]: false } };
        expect(yield* assign).toMatchObject(denied);
        expect(yield* status).toMatchObject(denied);
      }
      state.owner = owner;
      for (const session of [
        { ...chat.session, providerSessionId: "stale" },
        { ...chat.session, botScoped: false },
        { ...chat.session, environmentId: EnvironmentId.make("another-host") },
      ]) {
        yield* chat.sessions.set(session);
        expect(yield* assign).toMatchObject(denied);
        expect(yield* status).toMatchObject(denied);
      }
      yield* chat.sessions.set(chat.session);
      state.run = { ...run, unattended: true };
      expect(yield* assign).toMatchObject(denied);
      expect(yield* status).toMatchObject(denied);
      state.run = run;
      const topic = state.caller;
      state.caller = {
        ...topic,
        lineage: { ...topic.lineage, parentThreadId: owner.mainThreadId },
      };
      expect(yield* status).toMatchObject(denied);
      state.caller = topic;
      const target = state.target;
      state.target = { ...target, runtimeMode: "full-access" };
      expect(yield* assign).toMatchObject({ code: "runtime_mode_escalation_denied" });
      state.target = target;
      expect(yield* assign).toEqual({
        assignmentId: receipt.id,
        botId: brief.botId,
        targetThreadId: receipt.threadId,
        state: "queued",
      });
      expect(yield* status).toMatchObject({ assignments: [{ answer: "Reviewed." }] });
      expect(yield* chat.recent).toMatchObject({ assignments: [{ id: receipt.id }] });
      expect(chat.reads).toEqual([{ ...source, assignmentId: receipt.id }, source]);
      expect(chat.writes).toEqual([{ ...source, run, targetBotId: brief.botId, text: brief.text }]);
    }),
);

it.effect("blocks bot messages and room posts on assigned turns and continuations only", () =>
  Effect.gen(function* () {
    const { state, run, receipt, writes, message, post } = yield* botChat();
    const owner = state.owner!;
    state.owner = { ...owner, grants: { ...owner.grants, delegate: false } };
    for (const active of [
      { ...run, userMessageId: receipt.messageId },
      { ...run, restartContinuationOfRunId: RunId.make("original") },
    ]) {
      state.run = active;
      expect(yield* message).toMatchObject({ code: "capability_denied" });
      expect(yield* post).toMatchObject({ code: "capability_denied" });
    }
    state.run = run;
    expect(yield* message).toMatchObject({ delivery: "started" });
    expect(yield* post).toMatchObject({ message: { id: "post" } });
    state.owner = null;
    expect(yield* message).toMatchObject({ delivery: "started" });
    expect(writes).toEqual(["message", "post", "message"]);
  }),
);

it.effect(
  "keeps discussion tools on the verified member's active run, even for identical rosters",
  () =>
    Effect.gen(function* () {
      const { state, call, message, assign, status, post, sessions, session, writes } =
        yield* botChat(matterRoomThreadId(roomId, botId));
      const denied = { code: "capability_denied" };
      const list = call("matter_room_list", {});
      const read = call("matter_room_read", { roomId });
      expect(yield* list).toEqual({ rooms: [state.rooms[0]] });
      expect(yield* read).toMatchObject({ room: { id: roomId } });
      expect(yield* call("matter_room_read", { roomId: siblingId })).toMatchObject(denied);
      expect(yield* call("matter_room_post", { roomId: siblingId, text: "hello" })).toMatchObject(
        denied,
      );
      expect(yield* post).toMatchObject({ message: { roomId } });
      expect(yield* message).toMatchObject(denied);
      expect(yield* assign).toMatchObject(denied);
      expect(yield* status).toMatchObject(denied);
      expect(yield* call("matter_bot_memory_read", { path: "MEMORY.md" })).toMatchObject(denied);

      const owner = state.owner!;
      state.owner = null;
      expect(yield* list).toMatchObject(denied);
      state.owner = { ...owner, id: state.rooms[0]!.memberIds[1]! };
      expect(yield* read).toMatchObject(denied);
      state.owner = { ...owner, grants: { ...owner.grants, messageBots: false } };
      expect(yield* post).toMatchObject(denied);
      state.owner = owner;
      yield* sessions.set({ ...session, providerSessionId: "replaced" });
      expect(yield* list).toMatchObject(denied);
      yield* sessions.set(session);
      const caller = state.caller;
      state.caller = {
        ...caller,
        lineage: { ...caller.lineage, parentThreadId: owner.mainThreadId },
      };
      expect(yield* read).toMatchObject(denied);
      state.caller = caller;
      const run = state.run;
      state.run = { ...run, activeAttemptId: null };
      expect(yield* post).toMatchObject(denied);
      state.run = run;
      state.rooms = state.rooms.filter((room) => room.id !== roomId);
      expect(yield* list).toMatchObject(denied);
      expect(yield* read).toMatchObject(denied);
      expect(yield* post).toMatchObject(denied);
      expect(writes).toEqual(["post"]);

      const personal = yield* botChat();
      expect(yield* personal.call("matter_room_list", {})).toEqual({ rooms: personal.state.rooms });
      expect(yield* personal.call("matter_room_read", { roomId: siblingId })).toMatchObject({
        room: { id: siblingId },
      });
    }),
);

it.effect("stages a new discussion artifact for its own room and keeps legacy Main replies", () =>
  Effect.gen(function* () {
    for (const threadId of [matterRoomThreadId(roomId, botId), matterBotMainThreadId(botId)]) {
      const { state, call, rooms } = yield* botChat(threadId);
      const userMessageId = MessageId.make("matter-room:delivery");
      const run = { ...state.run, userMessageId, rootNodeId: NodeId.make("root") };
      state.run = run;
      const { id: runId, requestedAt, rootNodeId } = run;
      const event: OrchestrationV2StoredEvent["event"] = {
        id: EventId.make("original"),
        type: "message.updated",
        occurredAt: requestedAt,
        threadId,
        runId,
        payload: {
          id: userMessageId,
          threadId,
          runId,
          nodeId: rootNodeId,
          role: "user",
          createdBy: "system",
          creationSource: "server",
          streaming: false,
          text: "Send the report",
          attachments: [],
          createdAt: requestedAt,
          updatedAt: requestedAt,
        },
      };
      const { artifact } = yield* decodeArtifact(
        yield* call("matter_bot_artifact_create", {
          kind: "doc",
          title: "Report",
          content: "Done",
        }),
      );
      const library = yield* Artifacts.MatterBotArtifacts;
      expect(yield* library.listWithTurns(botId)).toContainEqual(
        expect.objectContaining({
          id: artifact.id,
          turns: [expect.objectContaining({ runId, version: 1 })],
        }),
      );
      const input = { roomId, messageSeq: 1, artifactId: artifact.id, version: 1, text: "Done" };
      const published: string[] = [];
      let revoke = false;
      Object.assign(rooms, {
        prepareFileReply: ({ proof }) =>
          Effect.sync(() => {
            expect(proof).toMatchObject({ botId, run, artifactId: artifact.id, version: 1 });
            if (revoke) state.rooms = [];
            return 1;
          }),
        postFileReply: ({ attachment, text, roomId: id }) =>
          Effect.sync(() => {
            published.push(id);
            return {
              id: "report",
              roomId: id,
              seq: 2,
              speaker: botId,
              text,
              parentId: null,
              recipients: [],
              createdAt: "2026-12-12T12:00:00Z",
              attachments: [attachment],
            };
          }),
      } satisfies Pick<MatterBotRooms, "prepareFileReply" | "postFileReply">);
      const reply = (args: typeof input) =>
        call("matter_room_reply_file", args).pipe(
          Effect.provide(
            Layer.mock(EventSink.EventSinkV2)({
              readByCommandId: ({ commandId }) => Stream.succeed({ sequence: 1, commandId, event }),
            }),
          ),
        );
      if (threadId !== state.owner!.mainThreadId) {
        const denied = { code: "capability_denied" };
        expect(yield* call("matter_bot_artifact_list", {})).toMatchObject(denied);
        expect(yield* call("matter_bot_artifact_read", { artifactId: artifact.id })).toMatchObject(
          denied,
        );
        expect(
          yield* call("matter_bot_artifact_update", {
            artifactId: artifact.id,
            title: "Changed",
            content: "Changed",
            expectedVersion: 1,
          }),
        ).toMatchObject(denied);
        expect(yield* reply({ ...input, roomId: siblingId })).toMatchObject(denied);
        expect(yield* reply({ ...input, version: 2 })).toMatchObject(denied);
        const before = state.rooms;
        revoke = true;
        expect(yield* reply(input)).toMatchObject(denied);
        const files = yield* FileSystem.FileSystem;
        expect(yield* files.readDirectory((yield* Config.ServerConfig).attachmentsDir)).toEqual([]);
        state.rooms = before;
        revoke = false;
      }
      expect(yield* reply(input)).toMatchObject({
        message: {
          roomId,
          attachments: [{ id: expect.stringContaining("matter-room-" + roomId) }],
        },
      });
      expect(published).toEqual([roomId]);
    }
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        Artifacts.layer.pipe(Layer.provide(Sqlite.layerMemory)),
        IdAllocator.layer.pipe(Layer.provide(NodeCrypto.layerSecureRandom)),
        Layer.mock(PreviewBrowser)({}),
        Layer.mock(ProjectService)({}),
        Config.layerTest(process.cwd(), { prefix: "matter-room-mcp-" }).pipe(
          Layer.provideMerge(NodeServices.layer),
        ),
      ),
    ),
  ),
);
