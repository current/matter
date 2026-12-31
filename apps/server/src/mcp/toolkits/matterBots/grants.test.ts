import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  EventId,
  MessageId,
  ProjectId,
  RunId,
  ScheduledTaskId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { type MatterBotRoom, matterRoomThreadId } from "@t3tools/contracts/matterBotRooms";
import { type MatterBot, matterBotMainThreadId } from "@t3tools/contracts/matterNativeBots";
import {
  OrchestratorMcpFailure,
  type OrchestratorMcpSaveScheduledTaskInput,
} from "@t3tools/contracts/orchestratorMcp";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as McpToolkitSupport from "../../../../testkit/McpToolkitSupport.ts";
import type { MatterBotRooms } from "../../../matter/bots/MatterBotRooms.ts";
import * as Service from "../../../matter/bots/MatterBotService.ts";
import * as ProjectionStore from "../../../orchestration-v2/ProjectionStore.ts";
import * as PeerForwarding from "../../../peer/PeerForwarding.ts";
import * as PeerLinkRequests from "../../../peer/PeerLinkRequests.ts";
import * as PeerLinks from "../../../peer/PeerLinks.ts";
import * as RemoteDelegation from "../../../peer/RemoteDelegation.ts";
import * as Invocation from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { idleThreadProjection, liveThreadShell } from "../../McpToolAccess.testkit.ts";
import * as OrchestratorMcpService from "../../OrchestratorMcpService.ts";
import * as ThreadMetadataMcpService from "../../ThreadMetadataMcpService.ts";
import * as OrchestratorHandlers from "../orchestrator/handlers.ts";
import { OrchestratorToolkit } from "../orchestrator/tools.ts";
import * as Grants from "./grants.ts";

it.effect(
  "limits discussion discovery, calls and deferred targets even with delegation granted",
  () =>
    Effect.gen(function* () {
      const id = "11111111-1111-4111-8111-111111111111";
      const scope = Invocation.McpInvocationContext.of({
        environmentId: EnvironmentId.make("host"),
        capabilities: new Set(["orchestration", "preview"]),
        issuedAt: 0,
        requestNamespace: "test",
        client: undefined,
        thread: {
          threadId: matterRoomThreadId("22222222-2222-4222-8222-222222222222", id),
          providerSessionId: "session",
          providerInstanceId: ProviderInstanceId.make("codex"),
        },
      });
      const owner = {
        id,
        mainThreadId: matterBotMainThreadId(id),
        enabled: true,
        archivedAt: null,
        grants: {
          delegate: true,
          createBots: true,
          messageBots: true,
          browser: true,
          desktopApps: true,
          slack: true,
        },
      } as MatterBot;
      let bot: MatterBot | null = owner;
      let member = true;
      const rooms: Pick<MatterBotRooms, "read"> = {
        read: (roomId) => {
          const memberIds: readonly string[] = member ? [id] : [];
          return Effect.succeed({
            room: { id: roomId, memberIds } as MatterBotRoom,
            messages: [],
          });
        },
      };
      const gate = yield* Grants.check.pipe(
        Effect.provide(
          Layer.mock(Service.MatterBotService)({
            botForThread: () => Effect.succeed(bot),
            rooms: Effect.succeed(rooms as MatterBotRooms),
          }),
        ),
      );
      const check = (target: string, allowed: boolean) =>
        Effect.gen(function* () {
          expect(Grants.discussionAllows(scope, bot, target), target).toBe(allowed);
          expect(yield* gate({ target, method: "tools/list" }), target).toBe(allowed);
          expect(yield* gate({ target, method: "tools/call" }), target).toBe(allowed);
          expect(
            yield* gate({
              target: "tool_call",
              method: "tools/call",
              payload: { arguments: { name: ` ${target} ` } },
            }),
            target,
          ).toBe(allowed);
        }).pipe(Effect.provideService(Invocation.McpInvocationContext, scope));
      for (const tool of [
        "t3_project_read",
        "watch_pull_request",
        "t3_worktree_list",
        "matter_bot_ask",
        "matter_bot_show",
        "matter_bot_secret_request",
        "matter_bot_artifact_update",
        "matter_bot_memory_search",
        "matter_bot_attach_file",
        "matter_bot_artifact_read",
        "matter_bot_message",
        "matter_bot_assign",
        "matter_bot_create",
        "matter_bot_routine_create",
        "schedule_task",
        "run_scheduled_task_now",
        "delegate_task",
        "create_threads",
        "t3_thread_launch",
        "t3_thread_read",
        "t3_thread_search",
        "t3_thread_send",
        "t3_queue",
        "t3_pending_request",
        "t3_workflow",
        "design_handoff",
        "claude_cloud_launch",
        "grok_bot_send",
      ])
        yield* check(tool, false);
      for (const tool of [
        "matter_room_reply_file",
        "matter_room_read",
        "matter_bot_artifact_create",
        "preview_open",
        "matter_bot_desktop",
        "matter_bot_slack_post",
        "matter_bot_gmail_read",
        "tool_search",
      ])
        yield* check(tool, true);
      const projectCall = (name: string, threadId: string) =>
        gate({
          target: "tool_call",
          method: "tools/call",
          payload: { arguments: { name, arguments: { threadId } } },
        }).pipe(Effect.provideService(Invocation.McpInvocationContext, scope));
      expect(yield* projectCall("watch_pull_request", scope.thread!.threadId)).toBe(false);
      expect(yield* projectCall("watch_pull_request", owner.mainThreadId!)).toBe(false);
      expect(yield* projectCall("matter_bot_gmail_read", "thread-a:mail")).toBe(true);
      const listed = gate({
        target: "matter_room_read",
        method: "tools/list",
        requestContext: {},
      }).pipe(Effect.provideService(Invocation.McpInvocationContext, scope));
      member = false;
      expect(yield* listed).toBe(false);
      member = true;
      bot = {
        ...owner,
        grants: { ...owner.grants, browser: false, messageBots: false, slack: false },
      };
      for (const tool of [
        "matter_room_post",
        "preview_open",
        "matter_bot_desktop",
        "matter_bot_slack_post",
      ])
        yield* check(tool, false);
      bot = null;
      yield* check("matter_room_list", false);
      yield* check("preview_open", false);
      expect(
        Grants.discussionAllows(
          {
            ...scope,
            thread: { ...scope.thread!, threadId: ThreadId.make("matter-discussion-invalid") },
          },
          owner,
          "matter_room_list",
        ),
      ).toBe(false);
    }),
);
it.effect("limits check-ins at discovery, direct calls and deferred calls", () =>
  Effect.gen(function* () {
    let restriction: "daily" | undefined = "daily";
    const sessions = yield* McpProviderSessions.McpProviderSessions;
    const gate = yield* Grants.check.pipe(
      Effect.provide(
        Layer.mock(Service.MatterBotService)({
          botTurnRestriction: () => Effect.succeed(restriction),
        }),
      ),
    );
    const scope = Invocation.McpInvocationContext.of({
      environmentId: EnvironmentId.make("host"),
      capabilities: new Set(["orchestration"]),
      issuedAt: 0,
      requestNamespace: "test",
      client: undefined,
      thread: {
        threadId: ThreadId.make("matter-bot-scout"),
        sessionProfile: "bot",
        providerSessionId: "session",
        providerInstanceId: ProviderInstanceId.make("claudeAgent"),
      },
    });
    const config = {
      environmentId: scope.environmentId,
      threadId: scope.thread!.threadId,
      providerSessionId: "session",
      providerInstanceId: scope.thread!.providerInstanceId,
      sessionProfile: "bot" as const,
      endpoint: "http://localhost/mcp",
      authorizationHeader: "Bearer fixture",
      browserToolsAvailable: false,
      botToolPolicy: {
        nativeCodingTools: false,
        matterTools: [
          "matter_bot_ask",
          "matter_bot_update",
          "matter_bot_scratchpad_add",
          "matter_bot_secret_request",
          "matter_bot_gmail_search",
          "matter_bot_calendar_list",
        ],
      },
    };
    yield* sessions.set(config);
    const allowed = (target: string, method = "tools/call", nested?: string) =>
      gate({
        method,
        target,
        payload: { arguments: { name: nested } },
        requestContext: {},
      }).pipe(Effect.provideService(Invocation.McpInvocationContext, scope));
    for (const method of ["tools/list", "tools/call"]) {
      expect(yield* allowed("matter_bot_ask", method)).toBe(true);
      expect(yield* allowed("matter_bot_update", method)).toBe(false);
      expect(yield* allowed("matter_bot_scratchpad_add", method)).toBe(false);
      expect(yield* allowed("matter_bot_secret_request", method)).toBe(false);
    }
    expect(yield* allowed("tool_call", "tools/call", "matter_bot_update")).toBe(false);
    restriction = undefined;
    expect(yield* allowed("matter_bot_secret_request")).toBe(true);
    expect(yield* allowed("matter_bot_gmail_search")).toBe(true);
    expect(yield* allowed("tool_call", "tools/call", "matter_bot_calendar_list")).toBe(true);
    expect(yield* allowed("matter_bot_scratchpad_add")).toBe(true);
    for (const method of ["tools/list", "tools/call"]) {
      expect(yield* allowed("matter_bot_show", method)).toBe(false);
    }
    expect(yield* allowed("tool_call", "tools/call", "matter_bot_show")).toBe(false);
    yield* sessions.set({ ...config, providerSessionId: "replacement" });
    expect(yield* allowed("matter_bot_ask")).toBe(false);
  }).pipe(Effect.provide(McpProviderSessions.layer)),
);

const scheduler = "33333333-3333-4333-8333-333333333333";
const main = matterBotMainThreadId(scheduler);
const room = matterRoomThreadId("22222222-2222-4222-8222-222222222222", scheduler);
const taskId = ScheduledTaskId.make("scheduled-task:1");
const elsewhere = EnvironmentId.make("elsewhere");

type Thread = {
  readonly id: ThreadId;
  readonly root?: ThreadId;
  readonly launchedFrom?: ThreadId;
  /** The thread whose agent sent the message this thread is answering. */
  readonly sender?: ThreadId;
};

const topic: Thread = { id: ThreadId.make("matter-topic-1"), root: main };
const launched: Thread = { id: ThreadId.make("launched"), launchedFrom: topic.id };
const launchedSubagent: Thread = { id: ThreadId.make("launched-subagent"), root: launched.id };
const threads: ReadonlyArray<Thread> = [
  { id: main },
  topic,
  { id: room, root: main },
  { id: ThreadId.make("bot-subagent"), root: main },
  launched,
  launchedSubagent,
  { id: ThreadId.make("launched-twice"), launchedFrom: launchedSubagent.id },
  { id: ThreadId.make("asked-by-bot"), sender: main },
  { id: ThreadId.make("coding") },
  { id: ThreadId.make("coding-child"), root: ThreadId.make("coding") },
  { id: ThreadId.make("launched-by-coding"), launchedFrom: ThreadId.make("coding") },
];
const coding = ["coding", "coding-child", "launched-by-coding"];

const seedThreads = Effect.gen(function* () {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  for (const { id, root, launchedFrom, sender } of threads) {
    const shell = liveThreadShell(id);
    const runId = RunId.make(`run:${id}`);
    const messageId = MessageId.make(`message:${id}`);
    const event = { threadId: id, occurredAt: shell.createdAt };
    yield* projections.apply({
      ...event,
      id: EventId.make(`thread:${id}`),
      type: "thread.created",
      payload: {
        ...idleThreadProjection(shell).thread,
        lineage: { ...shell.lineage, rootThreadId: root ?? id },
        ...(launchedFrom ? { launchedFrom: { threadId: launchedFrom } } : {}),
      },
    });
    yield* projections.apply({
      ...event,
      id: EventId.make(`message:${id}`),
      type: "message.updated",
      payload: {
        id: messageId,
        threadId: id,
        runId,
        nodeId: null,
        role: "user",
        createdBy: sender ? "agent" : "user",
        creationSource: sender ? "mcp" : "web",
        ...(sender ? { senderThreadId: sender } : {}),
        text: "Check the build every hour",
        attachments: [],
        streaming: false,
        createdAt: shell.createdAt,
        updatedAt: shell.createdAt,
      },
    });
    yield* projections.apply({
      ...event,
      id: EventId.make(`run:${id}`),
      type: "run.updated",
      runId,
      payload: {
        id: runId,
        threadId: id,
        ordinal: 1,
        providerInstanceId: shell.providerInstanceId,
        modelSelection: shell.modelSelection,
        providerThreadId: null,
        userMessageId: messageId,
        rootNodeId: null,
        activeAttemptId: null,
        status: "running",
        requestedAt: shell.createdAt,
        startedAt: shell.createdAt,
        completedAt: null,
        checkpointId: null,
        contextHandoffId: null,
      },
    });
  }
});

const schedule = (caller: Thread, input: OrchestratorMcpSaveScheduledTaskInput) =>
  Effect.gen(function* () {
    const saved: string[] = [];
    // Reaching a save is the point; failing there spares a whole task in the reply.
    const saves = (what: string) => () =>
      Effect.sync(() => saved.push(what)).pipe(
        Effect.andThen(
          Effect.fail(new OrchestratorMcpFailure({ code: "invalid_request", message: what })),
        ),
      );
    const layer = McpToolAccess.HandlersLayer.layer(OrchestratorHandlers.layer).pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          Layer.succeed(Invocation.McpInvocationContext, {
            environmentId: EnvironmentId.make("here"),
            requestNamespace: "test",
            thread: {
              threadId: caller.id,
              providerSessionId: "session",
              providerInstanceId: liveThreadShell(caller.id).providerInstanceId,
            },
            client: undefined,
            capabilities: new Set(["orchestration"] as const),
            issuedAt: 0,
          }),
          Layer.mock(OrchestratorMcpService.OrchestratorMcpService)({
            scheduleTask: saves("created"),
            updateScheduledTask: saves("updated"),
          }),
          Layer.mock(PeerForwarding.PeerForwarding)({ call: saves("sent to the link") as never }),
          Layer.mock(PeerLinkRequests.PeerLinkRequests)({}),
          Layer.mock(PeerLinks.PeerLinks)({}),
          Layer.mock(RemoteDelegation.RemoteDelegation)({}),
          Layer.mock(ThreadMetadataMcpService.ThreadMetadataMcpService)({}),
        ),
      ),
    );
    const result = yield* OrchestratorToolkit.pipe(
      Effect.flatMap((tools) =>
        tools.handle("schedule_task", input as never).pipe(Stream.unwrap, Stream.runCollect),
      ),
      Effect.map((parts) => parts.at(-1)?.result),
      Effect.provide(layer),
    );
    return { saved, result };
  });

const everyHour = { type: "interval" as const, everyMs: 3_600_000 };
const create: OrchestratorMcpSaveScheduledTaskInput = { prompt: "Check", schedule: everyHour };

it.effect("only the user's Confirm schedules a bot's work, wherever the bot does it from", () =>
  Effect.gen(function* () {
    yield* seedThreads;
    for (const caller of threads) {
      const refused = !coding.includes(caller.id);
      for (const [input, saved] of [
        [create, "created"],
        [{ ...create, projectId: ProjectId.make("other") }, "created"],
        [{ ...create, environmentId: elsewhere }, "sent to the link"],
        [{ scheduledTaskId: taskId, prompt: "Something else" }, "updated"],
        [{ scheduledTaskId: taskId, schedule: everyHour }, "updated"],
        [{ scheduledTaskId: taskId, bindToCurrentThread: true }, "updated"],
        [{ scheduledTaskId: taskId, enabled: true }, "updated"],
        [{ scheduledTaskId: taskId, enabled: false, prompt: "Something else" }, "updated"],
      ] as const) {
        const outcome = yield* schedule(caller, input);
        const label = `${caller.id} ${JSON.stringify(input)}`;
        expect(outcome.saved, label).toEqual(refused ? [] : [saved]);
        if (refused)
          expect(outcome.result, label).toMatchObject({
            code: "capability_denied",
            message: expect.stringContaining("matter_bot_routine_create"),
          });
      }
      const paused = yield* schedule(caller, { scheduledTaskId: taskId, enabled: false });
      expect(paused.saved, caller.id).toEqual(["updated"]);
    }
  }).pipe(Effect.provide(McpToolkitSupport.makeMcpTestBaseLayer({ prefix: "t3-bot-schedules-" }))),
);
