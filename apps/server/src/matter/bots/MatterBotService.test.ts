import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  ProjectId,
  ProviderInstanceId,
  RuntimeRequestId,
  ThreadId,
  type MatterBotCreateRequest,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Addons from "../../bots/AddonConfigService.ts";
import * as Config from "../../config.ts";
import { idleThreadProjection, liveThreadShell } from "../../mcp/McpToolAccess.testkit.ts";
import { EventSinkRequestPending } from "../../orchestration-v2/EventSink.ts";
import { OrchestratorDispatchError } from "../../orchestration-v2/Orchestrator.ts";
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

it("finds what a bot waits on you for, in its main chat and the chats it owns", () => {
  const waiting = (...family: OrchestrationV2ThreadShell[]) => Bots.botRequestWaiting(main, family);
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
});

it.effect(
  "refuses spoken words while the bot or a chat it owns waits on a request, and sends typed ones",
  () =>
    Effect.gen(function* () {
      const sent: Threads.ThreadManagementSendInput[] = [];
      const projectId = ProjectId.make("vm");
      let family: OrchestrationV2ThreadShell[] = [];
      // A request the bot raised after the host looked: the bot's chat refuses as it commits.
      let raisedAsSent = false;
      const deps = Layer.mergeAll(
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
          sendToThread: (input) => {
            if (raisedAsSent && input.refuseWhileRequestPending) {
              return Effect.fail(
                new OrchestratorDispatchError({
                  commandId: input.commandId,
                  commandType: "message.dispatch",
                  cause: new EventSinkRequestPending({ kind: "approval" }),
                }),
              );
            }
            sent.push(input);
            return Effect.succeed({
              delivery: "started",
              message: { id: input.messageId },
            } as Threads.ThreadManagementSendResult);
          },
        }),
      );
      const services = Bots.layer.pipe(
        Layer.provideMerge(deps),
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
        const speak = (text: string) => bots.message(bot.id, text, "user", undefined, "voice");

        // Nothing waits: spoken words are a message like any other.
        family = [thread(mainId, {})];
        expect((yield* speak("how is the build")).delivery).toBe("started");
        expect(sent.map((input) => input.text)).toEqual(["how is the build"]);

        // An approval in the bot's own chat: refused, and nothing reaches the chat.
        family = [thread(mainId, { pendingRuntimeRequest: request("command") })];
        const refused = yield* Effect.flip(speak("yes go ahead"));
        expect([refused.reason, refused.waitingOn]).toEqual(["request_waiting", "approval"]);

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
        expect(sent).toHaveLength(1);

        // An approval raised between the host's look and the send: the chat refuses the words as
        // it takes them, and the host says why.
        family = [thread(mainId, {})];
        raisedAsSent = true;
        const raced = yield* Effect.flip(speak("go ahead"));
        expect([raced.reason, raced.waitingOn]).toEqual(["request_waiting", "approval"]);
        expect(sent).toHaveLength(1);
        expect(sent[0]?.refuseWhileRequestPending).toBe(true);
        raisedAsSent = false;

        // A client that says nothing of how the words came (typed, or an older build) still sends.
        expect((yield* bots.message(bot.id, "typed while it waits", "user")).delivery).toBe(
          "started",
        );
        expect(sent.map((input) => input.text)).toEqual([
          "how is the build",
          "typed while it waits",
        ]);
        expect(sent[1]?.refuseWhileRequestPending).toBeUndefined();
      }).pipe(Effect.provide(services));
    }),
);
