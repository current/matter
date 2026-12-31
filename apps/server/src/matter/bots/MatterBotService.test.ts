import { SessionStore } from "../../auth/SessionStore.ts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  AuthSessionId,
  EnvironmentId,
  NodeId,
  ProjectId,
  RunId,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import {
  matterBotTopicThreadId,
  type MatterBotCreateRequest,
} from "@t3tools/contracts/matterNativeBots";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Auth from "../../auth/EnvironmentAuth.ts";
import { ServerEnvironmentIdentity } from "../../environment/ServerEnvironment.ts";
import { RemoteDelegation } from "../../peer/RemoteDelegation.ts";
import { ScheduledTaskService } from "../../scheduledTasks/ScheduledTaskService.ts";
import * as Http from "./matterBotsHttp.ts";
import * as Rooms from "./MatterBotRooms.ts";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as Addons from "../../bots/AddonConfigService.ts";
import * as Config from "../../config.ts";
import { idleThreadProjection, liveThreadShell } from "../../mcp/McpToolAccess.testkit.ts";
import { EventSinkRequestPending } from "../../orchestration-v2/EventSink.ts";
import {
  MatterBotTopicLaunch,
  OrchestratorDispatchError,
} from "../../orchestration-v2/Orchestrator.ts";
import * as Launch from "../../orchestration-v2/ThreadLaunchService.ts";
import * as EventSink from "../../orchestration-v2/EventSink.ts";
import * as Threads from "../../orchestration-v2/ThreadManagementService.ts";
import * as Folders from "../../project/ManagedProjectFolders.ts";
import * as DocumentText from "../../provider/DocumentText.ts";
import type { LinkedRequests } from "../../peer/RemoteDelegation.ts";
import { requestWaitingIn, type PendingRequest } from "../requestWaiting.ts";
import * as Bots from "./MatterBotService.ts";
import * as Store from "./MatterBotStore.ts";

/** No stored events: the tests nudge Talk's hold through linked reports. */
const noEvents = Layer.mock(EventSink.EventSinkV2)({
  latestSequence: () => Effect.succeed(0),
  stream: () => Stream.never,
});

const environmentId = EnvironmentId.make("host");
const botHttp = Effect.fn("botHttp")(function* (service: Layer.Layer<Bots.MatterBotService>) {
  const store = yield* Store.MatterBotStore;
  const { handler, dispose } = HttpRouter.toWebHandler(
    Http.layer.pipe(
      Layer.provideMerge([
        Layer.mock(DocumentText.DocumentText)({}),
        NodeServices.layer,
        Layer.succeed(Store.MatterBotStore, store),
        service,
        Layer.mock(ServerEnvironmentIdentity)({
          getEnvironmentId: Effect.succeed(environmentId),
        }),
        Layer.mock(RemoteDelegation)({}),
        Layer.mock(ScheduledTaskService)({}),
        Layer.succeed(Config.ServerConfig, yield* Config.ServerConfig),
      ]),
      Layer.provideMerge(
        Layer.mock(Auth.EnvironmentAuth)({
          authenticateHttpRequest: ({ headers }) =>
            !headers.authorization
              ? Effect.fail(new Auth.ServerAuthMissingCredentialError())
              : Effect.succeed({
                  sessionId: AuthSessionId.make("test"),
                  subject: "test",
                  method: "bearer-access-token" as const,
                  scopes:
                    headers.authorization === "reader"
                      ? ["orchestration:read"]
                      : headers.authorization === "write-only"
                        ? ["orchestration:operate"]
                        : ["orchestration:read", "orchestration:operate"],
                }),
        }),
      ),
    ),
    { disableLogger: true },
  );
  yield* Effect.addFinalizer(() => Effect.promise(dispose));
  return (authorization: string, path: string, body?: unknown, method = body ? "POST" : "GET") =>
    Effect.promise(() =>
      handler(
        new Request("http://localhost/api/mattr/native-bots/" + path, {
          method,
          headers: { authorization, "content-type": "application/json" },
          ...(body ? { body: JSON.stringify(body) } : {}),
        }),
      ),
    );
});

const botHttpTestLayer = Layer.merge(
  NodeSqliteClient.layer({ filename: ":memory:" }),
  Store.layer.pipe(
    Layer.provideMerge(Config.layerTest(process.cwd(), { prefix: "matter-bot-http-" })),
    Layer.provide(NodeServices.layer),
  ),
);

const botHttpTestRooms = Effect.gen(function* () {
  const store = yield* Store.MatterBotStore;
  const rooms = yield* Rooms.makeRooms({
    all: store.list(true),
    ensureMainThread: () => Effect.die("unexpected thread launch"),
    ensureRoomThread: () => Effect.die("unexpected discussion launch"),
  }).pipe(Effect.provide(Layer.mock(Threads.ThreadManagementService)({})));

  return rooms;
});

it.effect("new bot defaults require read and operate access before parsing a host request", () =>
  Effect.gen(function* () {
    const rooms = yield* botHttpTestRooms;
    const call = yield* botHttp(
      Layer.mock(Bots.MatterBotService)({
        enabled: Effect.succeed(true),
        requireEnabled: Effect.void,
        rooms: Effect.succeed(rooms),
      }),
    );
    for (const [path, method] of [
      ["host/model-default/review", "POST"],
      ["host/model-default", "PUT"],
      ["host/model-default/create", "POST"],
    ] as const) {
      for (const scope of ["reader", "write-only"]) {
        expect((yield* call(scope, path, {}, method)).status).toBe(403);
      }
      expect((yield* call("operator", path, {}, method)).status).toBe(400);
    }
  }).pipe(Effect.provide(botHttpTestLayer)),
);

it.effect("only a host operator can restore the specific retirement shown in fleet health", () =>
  Effect.gen(function* () {
    const store = yield* Store.MatterBotStore;
    const bot = yield* store.create(
      {
        name: "Scout",
        rolePrompt: "Review releases",
        avatar: { kind: "mascot", shape: 2, color: "cyan" },
        providerInstanceId: ProviderInstanceId.make("codex"),
        model: "test",
      },
      "user",
    );
    const archivedAt = "2026-12-01T01:00:00.000Z";
    const retired = yield* store.update(bot.id, { enabled: false, archivedAt });
    const rooms = yield* botHttpTestRooms;
    const call = yield* botHttp(
      Layer.mock(Bots.MatterBotService)({
        enabled: Effect.succeed(true),
        requireEnabled: Effect.void,
        rooms: Effect.succeed(rooms),
        fleetHealth: () => Effect.succeed([]),
        retired: () => Effect.succeed([retired]),
        restore: store.restore,
      }),
    );
    const request = (authorization: string, body?: unknown) =>
      call(authorization, body ? bot.id + "/restore" : "health", body);
    const reader = yield* request("reader");
    expect(yield* Effect.promise(() => reader.json())).toEqual({ health: [] });
    const operator = yield* request("operator");
    expect(yield* Effect.promise(() => operator.json())).toEqual({
      health: [],
      restore: {
        environmentId,
        bots: [{ id: bot.id, name: bot.name, handle: bot.handle, archivedAt }],
      },
    });
    const body = { environmentId, expectedArchivedAt: archivedAt };
    expect((yield* request("", body)).status).toBe(401);
    expect((yield* request("reader", body)).status).toBe(403);
    expect((yield* request("operator", { environmentId })).status).toBe(400);
    expect((yield* request("operator", { ...body, enabled: true })).status).toBe(400);
    expect((yield* request("operator", { ...body, environmentId: "other" })).status).toBe(409);
    expect((yield* request("operator", { ...body, expectedArchivedAt: "older" })).status).toBe(409);
    expect(yield* store.list()).toEqual([]);
    expect((yield* request("operator", body)).status).toBe(200);
    expect((yield* request("operator", body)).status).toBe(409);
    expect((yield* store.get(bot.id)).enabled).toBe(false);
  }).pipe(Effect.provide(botHttpTestLayer)),
);

it.effect("creates fresh topics once on the owning host and keeps their activity separate", () =>
  Effect.gen(function* () {
    const projectId = ProjectId.make("scratch");
    const launches: Launch.ThreadLaunchInput[] = [];
    const intros: Threads.ThreadManagementSendInput[] = [];
    const shells = new Map<ThreadId, OrchestrationV2ThreadShell>();
    let requestReads = 0;
    let replay: OrchestrationV2ThreadShell | undefined;
    const services = Layer.merge(Bots.layer, Store.layer).pipe(
      Layer.provideMerge([
        Addons.layer,
        noEvents,
        Layer.mock(SessionStore)({ cookieName: "test-session", legacyCookieName: undefined }),
        Layer.mock(Folders.ManagedProjectFolders)({
          namedProjectsRoot: "/projects",
          ensureScratchProject: Effect.succeed({ projectId }),
        }),
        Layer.mock(Launch.ThreadLaunchService)({
          launch: (input) =>
            Effect.gen(function* () {
              expect(yield* MatterBotTopicLaunch).toBe(input.matterBotTopicOf);
              const threadId = input.threadId!;
              const existing = shells.get(threadId);
              if (existing) {
                expect(launches.find((launch) => launch.threadId === threadId)?.commandId).toBe(
                  input.commandId,
                );
                return {
                  threadId,
                  projection: idleThreadProjection(replay ?? existing),
                  resumed: true,
                };
              }
              launches.push(input);
              const shell: OrchestrationV2ThreadShell = {
                ...liveThreadShell(threadId, { activeRunId: null }),
                status: "idle",
                title: input.title,
                projectId: input.projectId,
                lineage: {
                  rootThreadId: input.matterBotTopicOf ?? threadId,
                  parentThreadId: null,
                  relationshipToParent: null,
                },
              };
              shells.set(threadId, shell);
              return { threadId, projection: idleThreadProjection(shell), resumed: false };
            }),
        }),
        Layer.mock(Threads.ThreadManagementService)({
          sendToThread: (input) =>
            Effect.sync(() => {
              intros.push(input);
              return {
                delivery: "started",
                message: { id: input.messageId },
              } as Threads.ThreadManagementSendResult;
            }),
          getThreadShell: (id) => Effect.succeed(shells.get(id) ?? null),
          readShellSnapshot: () =>
            Effect.succeed(
              Effect.succeed({
                schemaVersion: 1,
                snapshotSequence: 1,
                threads: [...shells.values()],
                archivedThreads: [],
              }),
            ),
          readPendingRequests: () =>
            Effect.sync(() => {
              requestReads++;
              return [];
            }),
        }),
      ]),
      Layer.provideMerge(Config.layerTest(process.cwd(), { prefix: "matter-bot-topics-" })),
      Layer.provide(NodeServices.layer),
      Layer.provide(NodeSqliteClient.layer({ filename: ":memory:" })),
    );
    yield* Effect.gen(function* () {
      yield* (yield* Addons.AddonConfigService).setEnabled({ id: "matter-bots", enabled: true });
      const bots = yield* Bots.MatterBotService;
      const call = yield* botHttp(Layer.succeed(Bots.MatterBotService, bots));
      const input: MatterBotCreateRequest = {
        name: "Scout",
        rolePrompt: "Review releases",
        avatar: { kind: "mascot", shape: 2, color: "cyan" },
        providerInstanceId: ProviderInstanceId.make("codex"),
        model: "test",
      };
      const bot = yield* bots.create(input);
      expect(yield* bots.selfSettings(bot.id, {})).toMatchObject({
        replyMode: "messages",
        notifyOnFinish: true,
      });
      expect(
        yield* bots.selfSettings(
          bot.id,
          { rolePrompt: "Use Fahrenheit", dailyCheckIns: false },
          false,
        ),
      ).toMatchObject({
        instructions: "Use Fahrenheit",
        dailyCheckIns: false,
        notifyOnFinish: false,
      });
      expect(yield* bots.selfSettings(bot.id, {}, true)).toMatchObject({ notifyOnFinish: true });
      const mainId = bot.mainThreadId!;
      expect(intros).toHaveLength(0);
      const toolOverrides = { skills: { publish: false } };
      shells.set(mainId, { ...shells.get(mainId)!, toolOverrides, settledOverride: "settled" });
      const path = bot.id + "/topics";
      const first = {
        environmentId,
        title: "  Releases  ",
        clientNonce: "bf37ff05-86a0-4141-86b6-1858e516fe22",
      };
      const second = {
        environmentId,
        title: "Docs",
        clientNonce: "557dc012-2acc-408e-a99d-1ae8b05db93e",
      };
      const releases = matterBotTopicThreadId(first.clientNonce);
      const docs = matterBotTopicThreadId(second.clientNonce);
      const models = bot.id + "/topic-models";
      const reviewed = { threadId: releases, token: "a".repeat(64) };
      const change = {
        environmentId,
        botId: bot.id,
        clientNonce: first.clientNonce,
        topics: [reviewed],
      };
      for (const scope of ["reader", "write-only"]) {
        expect((yield* call(scope, models)).status).toBe(403);
        expect((yield* call(scope, models, change)).status).toBe(403);
      }
      for (const patch of [
        { environmentId: "other" },
        { botId: second.clientNonce },
        { topics: [reviewed, reviewed] },
        { topics: [] },
        { modelSelection: { instanceId: "other", model: "test" } },
      ])
        expect((yield* call("operator", models, { ...change, ...patch })).status).toBe(400);
      expect((yield* call("reader", path, first)).status).toBe(403);
      expect((yield* call("operator", path, { ...first, environmentId: "other" })).status).toBe(
        409,
      );
      expect((yield* call("operator", path, { ...first, projectId })).status).toBe(400);
      expect(launches).toHaveLength(1);
      for (const request of [first, first, second]) {
        const response = yield* call("operator", path, request);
        expect(yield* Effect.promise(() => response.json())).toEqual({
          environmentId,
          threadId: matterBotTopicThreadId(request.clientNonce),
        });
      }
      expect(launches).toHaveLength(3);
      expect(launches[1]).toMatchObject({
        threadId: releases,
        matterBotTopicOf: mainId,
        projectId,
        title: "Releases",
        titleRenamed: true,
        modelSelection: launches[0]!.modelSelection,
        runtimeMode: "approval-required",
        interactionMode: "default",
        workspaceStrategy: { type: "root" },
        createdBy: "user",
        toolOverrides,
      });
      expect(launches[1]).not.toHaveProperty("initialMessage");
      expect(yield* bots.prepareChat(bot.id)).toBe(mainId);
      expect((yield* bots.botForThread(releases))?.id).toBe(bot.id);

      const worker = familyThread("worker", { parent: releases, asks: "command" });
      const nested = familyThread("nested", { parent: worker.id });
      const fork = familyThread("fork", { parent: docs, relationship: "fork", asks: "command" });
      const forkWorker = familyThread("fork-worker", { parent: fork.id });
      for (const chat of [nested, worker, fork, forkWorker]) {
        shells.set(chat.id, {
          ...chat,
          projectId,
          lineage: { ...chat.lineage, rootThreadId: mainId },
        });
      }
      const newer = "2026-01-02T00:00:00.000Z";
      shells.set(docs, {
        ...shells.get(docs)!,
        updatedAt: DateTime.makeUnsafe(newer),
        settledOverride: "settled",
      });
      const origin = (threadId: ThreadId) => bots.computerOrigin(bot, threadId);
      expect(yield* origin(mainId)).toEqual({ kind: "main" });
      expect(yield* origin(releases)).toEqual({ kind: "topic", threadId: releases });
      expect(yield* origin(docs)).toEqual({ kind: "topic", threadId: docs });
      expect(yield* origin(nested.id)).toEqual({ kind: "topic", threadId: releases });
      expect(yield* origin(fork.id)).toBeNull();
      expect(yield* origin(forkWorker.id)).toBeNull();
      // A sign-in and a note go back to the topic they came from, never into Main.
      const before = intros.length;
      yield* bots.computerSignedIn(bot.id, "example.org", "signin:1", nested.id);
      yield* bots.computerSignedIn(bot.id, "example.org", "signin:2", fork.id);
      yield* bots.message(bot.id, "Use the blue one.", "user", undefined, undefined, releases);
      expect(
        (yield* Effect.flip(
          bots.message(bot.id, "Hi", "user", undefined, undefined, forkWorker.id),
        )).reason,
      ).toBe("not_found");
      expect(intros.slice(before).map((sent) => sent.threadId)).toEqual([
        releases,
        mainId,
        releases,
      ]);
      expect(requestReads).toBe(0);
      const response = yield* call("reader", path);
      expect(yield* Effect.promise(() => response.json())).toEqual({
        environmentId,
        mainThreadId: mainId,
        topics: [
          { threadId: docs, title: "Docs", updatedAt: newer, archived: true, activity: "idle" },
          {
            threadId: releases,
            title: "Releases",
            updatedAt: "2026-01-01T00:00:00.000Z",
            archived: false,
            activity: "needs-you",
          },
        ],
      });
      expect(yield* bots.withActivity(bot)).toMatchObject({
        topicsSupported: true,
        topicModelsSupported: true,
        activity: "needs-you",
      });
      shells.set(worker.id, {
        ...shells.get(worker.id)!,
        pendingRuntimeRequest: null,
        activityRunStatus: "running",
      });
      expect((yield* bots.withActivity(bot)).activity).toBe("working");
      const parent = shells.get(worker.id)!;
      const moved = ProjectId.make("other");
      shells.set(worker.id, { ...parent, projectId: moved });
      expect(yield* origin(nested.id)).toBeNull();
      shells.set(worker.id, {
        ...parent,
        lineage: { ...parent.lineage, parentThreadId: nested.id },
      });
      expect(yield* origin(nested.id)).toBeNull();
      shells.delete(worker.id);
      expect(yield* origin(nested.id)).toBeNull();
      expect((yield* bots.withActivity(bot)).activity).toBe("idle");
      yield* bots.update(bot.id, { enabled: false });
      expect((yield* bots.topics(bot.id)).topics.map((topic) => topic.activity)).toEqual([
        "offline",
        "offline",
      ]);
      expect((yield* Effect.flip(bots.createTopic(bot.id, first))).reason).toBe("disabled");

      const other = yield* bots.create({ ...input, projectId });
      expect((yield* Effect.flip(bots.createTopic(other.id, first))).reason).toBe("conflict");
      yield* bots.update(bot.id, { enabled: true });
      const topic = shells.get(releases)!;
      // Even a receipt replay after a matching preflight must still point to this bot and project.
      replay = { ...topic, lineage: { ...topic.lineage, rootThreadId: other.mainThreadId! } };
      expect((yield* Effect.flip(bots.createTopic(bot.id, first))).reason).toBe("conflict");
      replay = { ...topic, projectId: moved };
      expect((yield* Effect.flip(bots.createTopic(bot.id, first))).reason).toBe("conflict");
      replay = undefined;
      shells.set(worker.id, parent);
      shells.set(releases, {
        ...topic,
        handoff: {
          state: "departed",
          handoffId: "move",
          environmentId: EnvironmentId.make("away"),
          label: "Away",
          threadId: releases,
        },
      });
      expect(yield* origin(releases)).toBeNull();
      expect(yield* origin(nested.id)).toBeNull();
      shells.set(releases, { ...topic, projectId: moved });
      expect(yield* origin(releases)).toBeNull();
      expect((yield* Effect.flip(bots.createTopic(bot.id, first))).reason).toBe("conflict");
      expect((yield* bots.topics(bot.id)).topics.map((topic) => topic.threadId)).toEqual([docs]);
      const otherMain = other.mainThreadId!;
      expect(yield* bots.computerOrigin(other, docs)).toBeNull();
      expect(yield* bots.computerOrigin({ ...bot, mainThreadId: otherMain }, otherMain)).toBeNull();
      shells.set(otherMain, { ...shells.get(otherMain)!, projectId: moved });
      expect(yield* bots.computerOrigin(other, otherMain)).toBeNull();
      expect((yield* Effect.flip(bots.createTopic(other.id, second))).reason).toBe("thread");
      expect(launches).toHaveLength(4);
    }).pipe(Effect.provide(services));
  }),
);

it.effect(
  "creates one canonical thread, resolves its descendants and reuses the same message receipt on retry",
  () =>
    Effect.gen(function* () {
      const launched: Launch.ThreadLaunchInput[] = [];
      const sent: Threads.ThreadManagementSendInput[] = [];
      const child = ThreadId.make("child");
      const projectId = ProjectId.make("vm");
      let chatProject = projectId;
      const deps = Layer.mergeAll(
        Layer.mock(SessionStore)({
          cookieName: "test-session",
          legacyCookieName: undefined,
          listActive: () => Effect.succeed([]),
        }),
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
              projectId: chatProject,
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
      const services = Layer.merge(Bots.layer, Store.layer).pipe(
        Layer.provideMerge(deps),
        Layer.provide(noEvents),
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
        expect(yield* bots.prepareChat(bot.id)).toBe(bot.mainThreadId);
        expect(sent).toEqual([]);
        yield* bots.update(bot.id, { enabled: false });
        expect((yield* Effect.flip(bots.prepareChat(bot.id))).reason).toBe("disabled");
        yield* bots.update(bot.id, { enabled: true });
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
        expect(sent[0]).not.toHaveProperty("unattended");
        const origin = {
          kind: "telegram",
          accountId: "42",
          conversationId: "chat",
          threadId: "topic",
          senderName: "Ada",
          senderId: "1",
          group: true,
          owner: false,
          replyTo: "m",
          addressed: true,
        } as const;
        yield* bots.message(bot.id, "outside", origin, "event");
        expect(sent.pop()).toMatchObject({
          channelOrigin: origin,
          mode: "queue",
          freshContext: true,
          createdBy: "system",
        });
        expect(yield* bots.retired()).toEqual([]);
        yield* bots.archive(bot.id);
        expect((yield* Effect.flip(bots.message(bot.id, "hi", "user"))).reason).toBe("not_found");
        expect(yield* bots.list()).toEqual([]);
        expect((yield* bots.retired()).map((retired) => retired.name)).toEqual([bot.name]);

        const retired = (yield* bots.retired())[0]!;
        expect((yield* Effect.flip(bots.archive(bot.id))).reason).toBe("not_found");
        yield* bots.restore(bot.id, retired.archivedAt!);
        expect(yield* bots.retired()).toEqual([]);
        expect((yield* bots.list())[0]).toMatchObject({
          id: bot.id,
          enabled: false,
          activity: "offline",
          mainThreadId: bot.mainThreadId,
        });
        expect((yield* Effect.flip(bots.message(bot.id, "hi", "user"))).reason).toBe("disabled");
        expect(sent).toHaveLength(2);
        expect(launched).toHaveLength(1);

        // A workspace move can change the chat's project independently of the bot's binding.
        const release = ProjectId.make("release");
        chatProject = release;
        const lead = yield* bots.create({ ...input, projectId: chatProject, model: "lead-model" });
        expect(launched[1]?.projectId).toBe(chatProject);
        yield* bots.message(lead.id, "review", "user");
        expect(sent.at(-1)).toMatchObject({
          projectId: chatProject,
          modelSelection: { instanceId: input.providerInstanceId, model: "lead-model" },
        });
        chatProject = projectId;
        expect((yield* Effect.flip(bots.prepareChat(lead.id))).reason).toBe("thread");
        expect((yield* Effect.flip(bots.ensureMainThread(lead.id))).reason).toBe("thread");
        expect((yield* Effect.flip(bots.message(lead.id, "continue", "user"))).reason).toBe(
          "thread",
        );
        expect(sent).toHaveLength(3);
        chatProject = release;
        expect(yield* bots.ensureMainThread(lead.id)).toBe(lead.mainThreadId);
        expect(launched).toHaveLength(2);

        const legacy = yield* (yield* Store.MatterBotStore).create(input, "user");
        expect(legacy.mainThreadId).toBeNull();
        const thread = yield* bots.prepareChat(legacy.id);
        expect(thread).toBe(Bots.mainThreadIdFor(legacy.id));
        expect(yield* bots.prepareChat(legacy.id)).toBe(thread);
        expect(launched).toHaveLength(3);
        expect(sent).toHaveLength(3);
      }).pipe(Effect.provide(services));
    }),
);

it.effect("removes a bot whose chat failed to launch, so no bot is left without one", () =>
  Effect.gen(function* () {
    const projectId = ProjectId.make("vm");
    const deps = Layer.mergeAll(
      Layer.mock(SessionStore)({
        cookieName: "test-session",
        legacyCookieName: undefined,
        listActive: () => Effect.succeed([]),
      }),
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
      Layer.provide(noEvents),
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

const main = ThreadId.make("matter-bot-main");
/** A thread of the bot's family; `asks` puts a request on it. */
function familyThread(
  id: string,
  options: {
    readonly parent?: string;
    readonly relationship?: "subagent" | "fork";
    readonly sideChat?: boolean;
    readonly asks?: "command" | "user_input" | "auth_refresh";
    readonly ended?: boolean;
  } = {},
): OrchestrationV2ThreadShell {
  const shell = liveThreadShell(ThreadId.make(id));
  return {
    ...shell,
    lineage: {
      rootThreadId: main,
      parentThreadId: options.parent ? ThreadId.make(options.parent) : null,
      relationshipToParent: options.parent ? (options.relationship ?? "subagent") : null,
      ...(options.sideChat ? { sideChat: true } : {}),
    },
    activityRunStatus: options.ended ? null : "waiting",
    pendingRuntimeRequest: options.asks
      ? {
          id: RuntimeRequestId.make(`request:${id}`),
          kind: options.asks,
          createdAt: DateTime.makeUnsafe(0),
        }
      : null,
  };
}

it.effect("keeps a project lead active until its workers and their result deliveries settle", () =>
  Effect.gen(function* () {
    let family: OrchestrationV2ThreadShell[] = [];
    let requests: PendingRequest[] = [];
    const services = Layer.merge(Bots.layer, Store.layer).pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          Addons.layer,
          noEvents,
          Layer.mock(SessionStore)({ cookieName: "test-session", legacyCookieName: undefined }),
          Layer.mock(Folders.ManagedProjectFolders)({ namedProjectsRoot: "/projects" }),
          Layer.mock(Launch.ThreadLaunchService)({}),
          Layer.mock(Threads.ThreadManagementService)({
            readShellSnapshot: () =>
              Effect.succeed(
                Effect.succeed({
                  schemaVersion: 1,
                  snapshotSequence: 1,
                  threads: family,
                  archivedThreads: [],
                }),
              ),
            readPendingRequests: () => Effect.succeed(requests),
          }),
        ),
      ),
      Layer.provide(Config.layerTest(process.cwd(), { prefix: "matter-bot-workers-" })),
      Layer.provide(NodeServices.layer),
      Layer.provide(NodeSqliteClient.layer({ filename: ":memory:" })),
    );
    yield* Effect.gen(function* () {
      yield* (yield* Addons.AddonConfigService).setEnabled({ id: "matter-bots", enabled: true });
      const bots = yield* Bots.MatterBotService;
      const store = yield* Store.MatterBotStore;
      const base = familyThread(main, { ended: true });
      const bot = yield* store.create(
        {
          name: "Scout",
          rolePrompt: "Review releases",
          avatar: { kind: "mascot", shape: 2, color: "cyan" },
          providerInstanceId: base.providerInstanceId,
          model: "test",
          projectId: base.projectId,
          grants: { delegate: true, browser: false, messageBots: false, createBots: false },
        },
        "user",
      );
      const mainId = Bots.mainThreadIdFor(bot.id);
      const lead: OrchestrationV2ThreadShell = {
        ...base,
        id: mainId,
        lineage: { ...base.lineage, rootThreadId: mainId },
        status: "completed",
        activeRunId: null,
      };
      const bound = yield* store.update(bot.id, { mainThreadId: mainId });
      const activity = bots.list().pipe(Effect.map(([entry]) => entry?.activity));
      const worker: OrchestrationV2ThreadShell = {
        ...familyThread("worker", { parent: mainId, asks: "user_input", ended: true }),
        activeRunId: null,
        status: "completed",
      };
      const nested: OrchestrationV2ThreadShell = {
        ...familyThread("nested", { parent: worker.id }),
        status: "queued",
        activityRunStatus: "running",
      };
      const fork = familyThread("fork", { parent: mainId, relationship: "fork", asks: "command" });
      family = [lead, nested, worker, fork, familyThread("other", { parent: fork.id })];
      expect(yield* activity).toBe("working");
      family = [lead, worker, { ...nested, activityRunStatus: "waiting", status: "completed" }];
      expect(yield* activity).toBe("waiting");
      const pending = { taskId: "review", kind: "subagent" as const, childThreadId: worker.id };
      const awaitingResult = {
        ...lead,
        pendingBackgroundTasks: [pending],
        runningSubagentCount: 0,
      };
      family = [awaitingResult, worker];
      expect(yield* activity).toBe("waiting");
      family = [{ ...awaitingResult, status: "failed" }, worker];
      expect(yield* activity).toBe("failed");
      family = [lead, worker];
      expect(yield* activity).toBe("idle");
      expect(yield* bots.computerOrigin(bound, worker.id)).toBeNull();
      const localWorker = { ...worker, lineage: { ...worker.lineage, rootThreadId: mainId } };
      family = [lead, localWorker];
      expect(yield* bots.computerOrigin(bound, worker.id)).toEqual({ kind: "main" });
      family = [lead, worker, localWorker];
      expect(yield* bots.computerOrigin(bound, worker.id)).toBeNull();

      // A new turn in the same worker must not revive its previous turn's question.
      const old = worker.pendingRuntimeRequest!;
      requests = [{ ...old, threadId: worker.id, runLive: false }];
      family = [lead, { ...worker, status: "running", activityRunStatus: "running" }];
      expect(yield* activity).toBe("working");
      requests.push({
        ...old,
        id: RuntimeRequestId.make("new"),
        threadId: worker.id,
        runLive: true,
      });
      expect(yield* activity).toBe("needs-you");
      requests = [];
      const command = { kind: "command" as const, taskId: "sign-in" };
      family = [
        lead,
        {
          ...worker,
          pendingRuntimeRequest: null,
          pendingBackgroundTasks: [{ ...command, awaited: true, needsUserAction: true }],
        },
      ];
      expect(yield* activity).toBe("needs-you");
      family = [{ ...lead, pendingBackgroundTasks: [command] }, fork];
      expect(yield* activity).toBe("idle");
    }).pipe(Effect.provide(services));
  }),
);

it("finds what a bot waits on you for, in its main chat and the chats it owns", () => {
  const waiting = (...family: OrchestrationV2ThreadShell[]) =>
    requestWaitingIn(main, family)?.kind ?? null;
  expect(waiting(familyThread("matter-bot-main"))).toBeNull();
  expect(waiting(familyThread("matter-bot-main", { asks: "command" }))).toBe("approval");
  expect(waiting(familyThread("matter-bot-main", { asks: "user_input" }))).toBe("question");
  // A request left on the main chat after its run ended still shows its card there.
  expect(waiting(familyThread("matter-bot-main", { asks: "command", ended: true }))).toBe(
    "approval",
  );
  // A subagent of a subagent, listed before its parent, and a side chat.
  expect(
    waiting(
      familyThread("grandchild", { parent: "child", asks: "command" }),
      familyThread("child", { parent: "matter-bot-main" }),
      familyThread("matter-bot-main"),
    ),
  ).toBe("approval");
  expect(
    waiting(
      familyThread("matter-bot-main"),
      familyThread("aside", { parent: "matter-bot-main", sideChat: true, asks: "user_input" }),
    ),
  ).toBe("question");
  // An approval outranks a question, wherever each waits.
  expect(
    waiting(
      familyThread("matter-bot-main", { asks: "user_input" }),
      familyThread("child", { parent: "matter-bot-main", asks: "command" }),
    ),
  ).toBe("approval");
  // Not the bot's to answer for: a fork (the user's own chat) and its subagents, a child whose
  // run has ended, and a sign-in refresh, which is neither an approval nor a question.
  expect(
    waiting(
      familyThread("matter-bot-main", { asks: "auth_refresh" }),
      familyThread("fork", { parent: "matter-bot-main", relationship: "fork", asks: "command" }),
      familyThread("fork-child", { parent: "fork", asks: "command" }),
      familyThread("done", { parent: "matter-bot-main", asks: "command", ended: true }),
    ),
  ).toBeNull();
  // It names the request and the chat that asks, so Talk can show that card and no other.
  expect(
    requestWaitingIn(main, [
      familyThread("matter-bot-main"),
      familyThread("child", { parent: "matter-bot-main", asks: "user_input" }),
    ]),
  ).toEqual({ kind: "question", requestId: "request:child", threadId: "child" });
  // A task delegated from another machine is held to the owned chats' rule there: once its run
  // has ended, a request it left behind no longer asks.
  const task = (ended: boolean) =>
    requestWaitingIn(main, [familyThread("matter-bot-main", { asks: "command", ended })], {
      rootIsTask: true,
    });
  expect(task(false)?.kind).toBe("approval");
  expect(task(true)).toBeNull();
});

it("judges a request by the run that raised it", () => {
  const request = (id: string, kind: string, runLive: boolean | null, threadId = "child") => ({
    id: RuntimeRequestId.make(id),
    threadId: ThreadId.make(threadId),
    kind,
    runLive,
  });
  const family = [
    familyThread("matter-bot-main"),
    // The chat runs again, and its summary still names the approval its failed run left.
    familyThread("child", { parent: "matter-bot-main", asks: "command" }),
  ];
  const waiting = (...requests: ReturnType<typeof request>[]) =>
    requestWaitingIn(main, family, { requests });
  // A request from an ended run never counts, though a new run goes in its chat.
  expect(waiting(request("request:child", "command", false))).toBeNull();
  // One the new run raised does, and the stale approval before it does not outrank it.
  expect(
    waiting(request("request:child", "command", false), request("request:new", "user_input", true)),
  ).toEqual({ kind: "question", requestId: "request:new", threadId: "child" });
  // A run not on record leaves it to the chat's own run, as does reading no requests at all.
  expect(waiting(request("request:child", "command", null))?.kind).toBe("approval");
  expect(waiting()?.kind).toBe("approval");
  // The bot's own chat keeps its card whatever became of the run.
  expect(
    requestWaitingIn(main, [familyThread("matter-bot-main", { asks: "command", ended: true })], {
      requests: [request("request:matter-bot-main", "command", false, "matter-bot-main")],
    })?.kind,
  ).toBe("approval");
});

it.effect(
  "refuses spoken words while the bot or a chat it owns waits on a request, and sends typed ones",
  () =>
    Effect.gen(function* () {
      const sent: Threads.ThreadManagementSendInput[] = [];
      const projectId = ProjectId.make("vm");
      let family: OrchestrationV2ThreadShell[] = [];
      // A request the bot raised after the host looked: the bot's chat refuses as it commits.
      let raisedAsSent: EventSinkRequestPending | null = null;
      // What the bot's tasks in linked environments say when read.
      let linked: LinkedRequests = {
        clearedTaskIds: [],
        waiting: null,
        verified: true,
        unreachable: null,
      };
      const linkedAskedFor: Array<ReadonlySet<ThreadId>> = [];
      // Whether each of those reads asked for every machine to be read now.
      const linkedFresh: Array<boolean> = [];
      // What happens once spoken words are in the chat, held, before the host reads again.
      let afterHeldCommit: (() => void) | null = null;
      // What happens once the host has read the linked machines after that commit.
      let afterLinkedRead: (() => void) | null = null;
      const settled: Array<{ readonly runId: string; readonly send: boolean }> = [];
      // The held message left the queue another way before the host came back for it.
      let heldMessageGone = false;
      // A card raised here while the linked machines were read again, met as the words go on.
      let raisedAsSentOn: EventSinkRequestPending | null = null;
      const sentOnWith: Array<ReadonlyArray<string>> = [];
      const deps = Layer.mergeAll(
        Layer.mock(SessionStore)({
          cookieName: "test-session",
          legacyCookieName: undefined,
          listActive: () => Effect.succeed([]),
        }),
        Addons.layer,
        Layer.mock(Folders.ManagedProjectFolders)({
          namedProjectsRoot: "/projects",
          ensureScratchProject: Effect.succeed({ projectId }),
        }),
        Layer.mock(Launch.ThreadLaunchService)({
          launch: (input) =>
            Effect.succeed({
              threadId: input.threadId!,
              projection: idleThreadProjection(liveThreadShell(input.threadId!)),
              resumed: false,
            }),
        }),
        Layer.mock(Threads.ThreadManagementService)({
          getThreadShell: (id) => Effect.succeed({ ...liveThreadShell(id), projectId }),
          readShellSnapshot: () =>
            Effect.succeed(
              Effect.succeed({
                schemaVersion: 1,
                snapshotSequence: 0,
                threads: family,
                archivedThreads: [],
              }),
            ),
          readPendingRequests: () => Effect.succeed([]),
          streamDomainEvents: Stream.never,
          sendToThread: (input) => {
            if (raisedAsSent && input.refuseWhileRequestPending) {
              return Effect.fail(
                new OrchestratorDispatchError({
                  commandId: input.commandId,
                  commandType: "message.dispatch",
                  cause: raisedAsSent,
                }),
              );
            }
            sent.push(input);
            const held = input.refuseWhileRequestPending?.hold === true;
            if (held) afterHeldCommit?.();
            return Effect.succeed({
              delivery: held ? "queued" : "started",
              message: { id: input.messageId },
              run: { id: RunId.make(`run:${input.messageId}`) },
            } as Threads.ThreadManagementSendResult);
          },
          settleHeldMessage: (input) => {
            if (!input.send && heldMessageGone) {
              return Effect.fail(
                new OrchestratorDispatchError({
                  commandId: input.commandId,
                  commandType: "queued-run.cancel",
                  cause: "not queued",
                }),
              );
            }
            if (input.send && raisedAsSentOn) {
              return Effect.fail(
                new OrchestratorDispatchError({
                  commandId: input.commandId,
                  commandType: "queued-run.start",
                  cause: raisedAsSentOn,
                }),
              );
            }
            settled.push({ runId: input.runId, send: input.send !== false });
            if (input.send) sentOnWith.push(input.send.clearedRemoteTaskIds);
            return Effect.succeed(input.send ? "started" : "cancelled");
          },
        }),
      );
      const services = Bots.layer.pipe(
        Layer.provideMerge(deps),
        Layer.provide(noEvents),
        Layer.provide(Config.layerTest(process.cwd(), { prefix: "matter-bot-voice-" })),
        Layer.provide(NodeServices.layer),
        Layer.provide(NodeSqliteClient.layer({ filename: ":memory:" })),
      );
      yield* Effect.gen(function* () {
        yield* (yield* Addons.AddonConfigService).setEnabled({ id: "matter-bots", enabled: true });
        const bots = yield* Bots.MatterBotService;
        const bot = yield* bots.create({
          name: "Rex",
          rolePrompt: "Ship releases",
          avatar: { kind: "mascot", shape: 2, color: "cyan" },
          providerInstanceId: ProviderInstanceId.make("codex"),
          model: "test",
        });
        const mainId = bot.mainThreadId!;
        const thread = (
          id: ThreadId,
          patch: Partial<OrchestrationV2ThreadShell>,
        ): OrchestrationV2ThreadShell => ({
          ...liveThreadShell(id),
          lineage: { rootThreadId: mainId, parentThreadId: null, relationshipToParent: null },
          activityRunStatus: "waiting",
          ...patch,
        });
        const request = (kind: "command" | "user_input") => ({
          id: RuntimeRequestId.make(`request:${kind}`),
          kind,
          createdAt: DateTime.makeUnsafe(0),
        });
        const speak = (text: string) =>
          bots.message(bot.id, text, "user", undefined, {
            linkedRequests: (owned, options) =>
              Effect.sync(() => {
                linkedAskedFor.push(owned);
                linkedFresh.push(options?.fresh === true);
                const read = linked;
                afterLinkedRead?.();
                return read;
              }),
          });

        const primaryTurn = () =>
          bots.message(bot.id, "hello", "user", "voice-test", {
            expectedBotId: bot.id,
            expectedThreadId: mainId,
            linkedRequests: () => Effect.succeed(linked),
          });
        yield* bots.setPrimary(bot.id);
        yield* bots.setPrimary(null);
        expect((yield* Effect.flip(primaryTurn())).reason).toBe("conflict");
        yield* bots.setPrimary(bot.id);
        yield* bots.update(bot.id, { enabled: false });
        expect((yield* Effect.flip(primaryTurn())).reason).toBe("disabled");
        yield* bots.update(bot.id, { enabled: true });
        expect(sent).toHaveLength(0);

        // Nothing waits: spoken words are a message like any other.
        family = [thread(mainId, {})];
        expect((yield* speak("how is the build")).delivery).toBe("started");
        expect(sent.map((input) => input.text)).toEqual(["how is the build"]);

        // An approval in the bot's own chat: refused, and nothing reaches the chat.
        family = [thread(mainId, { pendingRuntimeRequest: request("command") })];
        const refused = yield* Effect.flip(speak("yes go ahead"));
        expect([refused.reason, refused.waitingOn]).toEqual(["request_waiting", "approval"]);
        expect(refused.request).toEqual({
          id: "request:command",
          environmentId: null,
          threadId: mainId,
        });

        // A question its subagent asks, which the client may not have heard of yet.
        family = [
          thread(mainId, {}),
          thread(ThreadId.make("helper"), {
            lineage: {
              rootThreadId: mainId,
              parentThreadId: mainId,
              relationshipToParent: "subagent",
            },
            pendingRuntimeRequest: request("user_input"),
          }),
        ];
        const asked = yield* Effect.flip(speak("production"));
        expect([asked.reason, asked.waitingOn]).toEqual(["request_waiting", "question"]);
        expect(asked.request?.threadId).toBe("helper");
        expect(sent).toHaveLength(1);

        // The same subagent after its run ended with the question never answered: its card is
        // shown nowhere, so it no longer keeps spoken words from the bot.
        family = [thread(mainId, {}), { ...family[1]!, activityRunStatus: null }];
        expect((yield* speak("is it done")).delivery).toBe("started");
        expect(sent).toHaveLength(2);

        // A new run goes in that subagent's chat: the request counts again, whatever its age.
        // The shell names one request, and a newer one may wait behind one an ended run left.
        family = [
          thread(mainId, {}),
          {
            ...family[1]!,
            activityRunStatus: "running" as const,
            activityRunStartedAt: DateTime.makeUnsafe(1000),
          },
        ];
        expect((yield* Effect.flip(speak("production"))).reason).toBe("request_waiting");
        expect(sent).toHaveLength(2);

        // An approval raised between the host's look and the send: the chat refuses the words as
        // it takes them, and the host says why.
        family = [thread(mainId, {})];
        raisedAsSent = new EventSinkRequestPending({
          kind: "approval",
          requestId: RuntimeRequestId.make("request:raced"),
          threadId: mainId,
        });
        const raced = yield* Effect.flip(speak("go ahead"));
        expect([raced.reason, raced.waitingOn]).toEqual(["request_waiting", "approval"]);
        expect(raced.request?.id).toBe("request:raced");
        expect(sent).toHaveLength(2);
        expect(sent[0]?.refuseWhileRequestPending).toEqual({ clearedRemoteTaskIds: [] });
        raisedAsSent = null;

        // A subagent on a linked machine asks: the host reads that machine for the bot's own
        // chat and the chats it owns, and refuses with the chat that asks.
        const there = {
          environmentId: EnvironmentId.make("env-there"),
          threadId: ThreadId.make("thread-there"),
          label: "Studio",
        };
        family = [
          thread(mainId, {}),
          thread(ThreadId.make("helper"), {
            lineage: {
              rootThreadId: mainId,
              parentThreadId: mainId,
              relationshipToParent: "subagent",
            },
          }),
        ];
        linked = {
          clearedTaskIds: [],
          waiting: {
            ...there,
            kind: "question",
            requestId: "request:there",
            askingThreadId: ThreadId.make("thread-there-sub"),
          },
          verified: true,
          unreachable: null,
        };
        const far = yield* Effect.flip(speak("ship it"));
        expect([far.reason, far.waitingOn]).toEqual(["request_waiting", "question"]);
        expect(far.request).toEqual({
          id: "request:there",
          environmentId: "env-there",
          threadId: "thread-there-sub",
          label: "Studio",
        });
        expect([...linkedAskedFor.at(-1)!]).toEqual([mainId, "helper"]);
        // Talk asks the same of the host between sends, to show a wait this app cannot see.
        const waitsFresh: Array<boolean> = [];
        const waits = () =>
          bots.voiceWaiting(bot.id, (_owned, options) =>
            Effect.sync(() => {
              waitsFresh.push(options?.fresh === true);
              return linked;
            }),
          );
        expect((yield* waits())?.request?.id).toBe("request:there");
        // Asked plainly, the host reads each linked machine now, never a report.
        expect(waitsFresh).toEqual([true]);

        // That machine does not answer: whether it asks is unknown, so the words are kept back.
        linked = { clearedTaskIds: [], waiting: null, verified: false, unreachable: there };
        const unknown = yield* Effect.flip(speak("ship it"));
        expect([unknown.reason, unknown.waitingOn]).toEqual(["request_unknown", undefined]);
        expect(unknown.request).toEqual({ id: null, ...there });
        expect((yield* waits())?.reason).toBe("request_unknown");
        // So are they when a task there could not even be named.
        linked = { clearedTaskIds: [], waiting: null, verified: false, unreachable: null };
        expect((yield* Effect.flip(speak("ship it"))).reason).toBe("request_unknown");
        expect(sent).toHaveLength(2);

        // Read as waiting on nothing: the words go, naming the tasks that were read, and a task
        // delegated there since (unread) still refuses them as they commit.
        linked = {
          clearedTaskIds: [NodeId.make("task-there")],
          waiting: null,
          verified: true,
          unreachable: null,
        };
        expect(yield* waits()).toBeNull();
        const clear = linked;
        const asking: LinkedRequests = {
          clearedTaskIds: [],
          waiting: {
            ...there,
            kind: "approval",
            requestId: "request:late",
            askingThreadId: there.threadId,
          },
          verified: true,
          unreachable: null,
        };
        // Talk asks the host to answer once what waits changes: a linked machine's report of a
        // request is heard as it comes, with no poll between.
        const reported = yield* Queue.unbounded<void>();
        const linkedNow = {
          requestsWaiting: () => Effect.sync(() => linked),
          reportChanges: Effect.succeed(Stream.fromQueue(reported)),
        };
        const before = Bots.voiceWaitVersion(yield* waits());
        const held = yield* bots
          .voiceWaitingAfter(bot.id, linkedNow, before)
          .pipe(Effect.forkChild);
        yield* TestClock.adjust("1 second");
        linked = asking;
        yield* Queue.offer(reported, undefined);
        // In steps, so the nudge reaches the hold before its settle's clock moves.
        for (let step = 0; step < 10; step += 1) yield* TestClock.adjust("10 millis");
        const changed = yield* Fiber.join(held);
        expect(changed?.request?.id).toBe("request:late");
        // One that already differs answers at once; one that never changes, after 25 s.
        expect((yield* bots.voiceWaitingAfter(bot.id, linkedNow, before))?.request?.id).toBe(
          "request:late",
        );
        const quiet = yield* bots
          .voiceWaitingAfter(bot.id, linkedNow, Bots.voiceWaitVersion(changed))
          .pipe(Effect.forkChild);
        yield* TestClock.adjust("25 seconds");
        expect((yield* Fiber.join(quiet))?.request?.id).toBe("request:late");
        linked = clear;

        // With a task open there the words commit held, starting no turn, and that machine is
        // read twice more after the commit: clear both times, so the held message is sent on.
        // Both looks after the commit read every machine now, never a report.
        linkedAskedFor.length = 0;
        linkedFresh.length = 0;
        expect((yield* speak("ship it")).delivery).toBe("started");
        expect(sent[2]?.refuseWhileRequestPending).toEqual({
          clearedRemoteTaskIds: ["task-there"],
          hold: true,
        });
        expect(linkedAskedFor).toHaveLength(3);
        // The read before the send is one too: a report may be seconds old.
        expect(linkedFresh).toEqual([true, true, true]);
        expect(settled).toEqual([{ runId: `run:${sent[2]!.messageId}`, send: true }]);

        // The race, in each order. The task asks after it was read and before the words commit:
        // the read after the commit sees it, and the held words are taken back out of the chat.
        afterHeldCommit = () => {
          linked = asking;
        };
        const late = yield* Effect.flip(speak("and deploy"));
        expect([late.reason, late.waitingOn]).toEqual(["request_waiting", "approval"]);
        expect(late.request).toEqual({
          id: "request:late",
          environmentId: "env-there",
          threadId: "thread-there",
          label: "Studio",
        });
        expect(settled.at(-1)).toEqual({ runId: `run:${sent[3]!.messageId}`, send: false });
        // It stops answering in that window: unknown, so the words are taken back too.
        linked = clear;
        afterHeldCommit = () => {
          linked = { clearedTaskIds: [], waiting: null, verified: false, unreachable: there };
        };
        expect((yield* Effect.flip(speak("and deploy"))).reason).toBe("request_unknown");
        expect(settled.at(-1)?.send).toBe(false);
        // The bot's own subagent asks in that window: the same.
        linked = clear;
        afterHeldCommit = () => {
          family = [family[0]!, { ...family[1]!, pendingRuntimeRequest: request("command") }];
        };
        expect((yield* Effect.flip(speak("and deploy"))).waitingOn).toBe("approval");
        expect(settled.at(-1)?.send).toBe(false);
        family = [family[0]!, { ...family[1]!, pendingRuntimeRequest: null }];
        // Two machines, one slow. The quick one answers clear and then asks while the slow one
        // is still read (the read after the commit ends only when both have answered): the last
        // read of them all sees it, and the words are taken back.
        afterHeldCommit = null;
        let reads = 0;
        afterLinkedRead = () => {
          if ((reads += 1) === 2) linked = asking;
        };
        linkedAskedFor.length = 0;
        const slow = yield* Effect.flip(speak("and deploy"));
        expect([slow.reason, slow.request?.id]).toEqual(["request_waiting", "request:late"]);
        expect(linkedAskedFor).toHaveLength(3);
        expect(settled.at(-1)?.send).toBe(false);
        // A machine stops answering by the last read: unknown, so they are taken back too.
        linked = clear;
        reads = 0;
        afterLinkedRead = () => {
          if ((reads += 1) === 2)
            linked = { clearedTaskIds: [], waiting: null, verified: false, unreachable: there };
        };
        expect((yield* Effect.flip(speak("and deploy"))).reason).toBe("request_unknown");
        expect(settled.at(-1)?.send).toBe(false);
        // The task asks only after the last read: the words were in the chat, with every
        // machine read clear twice, before the request was. They go, as after any send.
        linked = clear;
        reads = 0;
        afterLinkedRead = () => {
          if ((reads += 1) === 3) linked = asking;
        };
        expect((yield* speak("and deploy")).delivery).toBe("started");
        expect(settled.at(-1)?.send).toBe(true);
        afterLinkedRead = null;
        // Sent on under the commit's own check, with the tasks that read named as clear.
        expect(sentOnWith.at(-1)).toEqual(["task-there"]);
        // A helper here asks during that second read: the commit that sends the words on
        // refuses them, they are taken back, and the refusal names that card.
        linked = clear;
        raisedAsSentOn = new EventSinkRequestPending({
          kind: "question",
          requestId: RuntimeRequestId.make("request:during-read"),
          threadId: mainId,
        });
        const during = yield* Effect.flip(speak("and deploy"));
        expect([during.reason, during.waitingOn, during.request?.id]).toEqual([
          "request_waiting",
          "question",
          "request:during-read",
        ]);
        expect(settled.at(-1)?.send).toBe(false);
        raisedAsSentOn = null;
        // Held words the user sent on by hand meanwhile are in the chat: reported as sent.
        linked = clear;
        afterHeldCommit = () => {
          linked = asking;
          heldMessageGone = true;
        };
        expect((yield* speak("never mind")).delivery).toBe("queued");
        heldMessageGone = false;
        afterHeldCommit = null;
        linked = clear;
        const heldSends = sent.splice(3);
        expect(heldSends.every((input) => input.refuseWhileRequestPending?.hold)).toBe(true);

        // A task delegated there since the first read (unread) still refuses them as they commit.
        raisedAsSent = new EventSinkRequestPending({ kind: "unverified" });
        expect((yield* Effect.flip(speak("and deploy"))).reason).toBe("request_unknown");
        raisedAsSent = null;
        linked = { clearedTaskIds: [], waiting: null, verified: true, unreachable: null };
        family = [thread(mainId, {})];
        // Nothing linked: no hold and no second read.
        linkedAskedFor.length = 0;
        settled.length = 0;
        expect((yield* speak("status")).delivery).toBe("started");
        expect(sent.pop()?.refuseWhileRequestPending).toEqual({ clearedRemoteTaskIds: [] });
        expect([linkedAskedFor.length, settled.length]).toEqual([1, 0]);

        // A client that says nothing of how the words came (typed, or an older build) still sends.
        expect((yield* bots.message(bot.id, "typed while it waits", "user")).delivery).toBe(
          "started",
        );
        expect(sent.map((input) => input.text)).toEqual([
          "how is the build",
          "is it done",
          "ship it",
          "typed while it waits",
        ]);
        expect(sent[3]?.refuseWhileRequestPending).toBeUndefined();
      }).pipe(Effect.provide(services));
    }),
);

it.effect(
  "updates main thread modelSelection.options and propagates Antigravity thought_level, Codex reasoningEffort, and Claude effort on the next turn",
  () =>
    Effect.gen(function* () {
      const projectId = ProjectId.make("project-1");
      const dispatched: Array<unknown> = [];
      const sent: Array<Parameters<Threads.ThreadManagementServiceShape["sendToThread"]>[0]> = [];
      const deps = Layer.mergeAll(
        Layer.mock(SessionStore)({
          cookieName: "t3",
          legacyCookieName: undefined,
          listActive: () => Effect.succeed([]),
        }),
        Addons.layer,
        Layer.mock(Folders.ManagedProjectFolders)({
          namedProjectsRoot: "/projects",
          ensureScratchProject: Effect.succeed({ projectId }),
        }),
        Layer.mock(Launch.ThreadLaunchService)({
          launch: (input) =>
            Effect.sync(() => {
              const threadId = input.threadId!;
              return {
                threadId,
                projection: idleThreadProjection(liveThreadShell(threadId)),
                resumed: false,
              };
            }),
        }),
        Layer.mock(Threads.ThreadManagementService)({
          getThreadShell: (id) =>
            Effect.succeed({
              ...liveThreadShell(id),
              projectId,
            }),
          dispatch: (command) =>
            Effect.sync(() => {
              dispatched.push(command);
              return {} as never;
            }),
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
      const services = Layer.merge(Bots.layer, Store.layer).pipe(
        Layer.provideMerge(deps),
        Layer.provide(noEvents),
        Layer.provide(Config.layerTest(process.cwd(), { prefix: "matter-bot-options-" })),
        Layer.provide(NodeServices.layer),
        Layer.provide(NodeSqliteClient.layer({ filename: ":memory:" })),
      );
      yield* Effect.gen(function* () {
        yield* (yield* Addons.AddonConfigService).setEnabled({ id: "matter-bots", enabled: true });
        const bots = yield* Bots.MatterBotService;
        const bot = yield* bots.create({
          name: "Helium",
          rolePrompt: "Think deeply",
          avatar: { kind: "mascot", shape: 1, color: "violet" },
          providerInstanceId: ProviderInstanceId.make("antigravity"),
          model: "gemini-4-neon",
          options: [{ id: "thought_level", value: "medium" }],
        });

        const cases = [
          {
            patch: { options: [{ id: "thought_level", value: "xhigh" }] },
            expected: {
              instanceId: ProviderInstanceId.make("antigravity"),
              model: "gemini-4-neon",
              options: [{ id: "thought_level", value: "xhigh" }],
            },
          },
          {
            patch: {
              providerInstanceId: ProviderInstanceId.make("codex"),
              model: "gpt-5.4",
              options: [{ id: "reasoningEffort", value: "high" }],
            },
            expected: {
              instanceId: ProviderInstanceId.make("codex"),
              model: "gpt-5.4",
              options: [{ id: "reasoningEffort", value: "high" }],
            },
          },
          {
            patch: {
              providerInstanceId: ProviderInstanceId.make("claudeAgent"),
              model: "claude-opus-4-6",
              options: [{ id: "effort", value: "max" }],
            },
            expected: {
              instanceId: ProviderInstanceId.make("claudeAgent"),
              model: "claude-opus-4-6",
              options: [{ id: "effort", value: "max" }],
            },
          },
        ] as const;

        for (const [index, entry] of cases.entries()) {
          const updated = yield* bots.update(bot.id, entry.patch);
          expect(updated.options).toEqual(entry.expected.options);
          expect(dispatched.at(-1)).toMatchObject({
            type: "thread.model-selection.set",
            threadId: bot.mainThreadId,
            modelSelection: entry.expected,
          });
          yield* bots.message(bot.id, `turn-${index}`, "user", `nonce-${index}`);
          expect(sent.at(-1)?.modelSelection).toEqual(entry.expected);
        }
      }).pipe(Effect.provide(services));
    }),
);
