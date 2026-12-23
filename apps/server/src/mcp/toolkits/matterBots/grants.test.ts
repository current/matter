import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  type MatterBot,
  type MatterBotRoom,
  matterBotMainThreadId,
  matterRoomThreadId,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { MatterBotRooms } from "../../../matter/bots/MatterBotRooms.ts";
import * as Service from "../../../matter/bots/MatterBotService.ts";
import * as Invocation from "../../McpInvocationContext.ts";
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

it.effect("blocks general scheduled-task mutations for bot sessions and bot-rooted threads", () =>
  Effect.gen(function* () {
    const gate = yield* Grants.check.pipe(
      Effect.provide(
        Layer.mock(Service.MatterBotService)({
          botTurnRestriction: () => Effect.succeed(undefined),
        }),
      ),
    );
    const makeScope = (threadId: ThreadId, sessionProfile?: "bot" | "coding") =>
      Invocation.McpInvocationContext.of({
        environmentId: EnvironmentId.make("host"),
        capabilities: new Set(["orchestration"]),
        issuedAt: 0,
        requestNamespace: "test",
        client: undefined,
        thread: {
          threadId,
          ...(sessionProfile ? { sessionProfile } : {}),
          providerSessionId: "session",
          providerInstanceId: ProviderInstanceId.make("claudeAgent"),
        },
      });
    const botId = "11111111-1111-4111-8111-111111111111";
    const botSession = makeScope(matterBotMainThreadId(botId), "bot");
    const unprofiledBot = makeScope(matterBotMainThreadId(botId));
    const coding = makeScope(ThreadId.make("thread:coding"), "coding");
    for (const tool of [
      "schedule_task",
      "update_scheduled_task",
      "delete_scheduled_task",
      "run_scheduled_task_now",
    ]) {
      for (const scope of [botSession, unprofiledBot]) {
        expect(
          yield* gate({ target: tool, method: "tools/list" }).pipe(
            Effect.provideService(Invocation.McpInvocationContext, scope),
          ),
          tool,
        ).toBe(false);
        expect(
          yield* gate({ target: tool, method: "tools/call" }).pipe(
            Effect.provideService(Invocation.McpInvocationContext, scope),
          ),
          tool,
        ).toBe(false);
        expect(
          yield* gate({
            target: "tool_call",
            method: "tools/call",
            payload: { arguments: { name: tool } },
          }).pipe(Effect.provideService(Invocation.McpInvocationContext, scope)),
          tool,
        ).toBe(false);
      }
      expect(
        yield* gate({ target: tool, method: "tools/call" }).pipe(
          Effect.provideService(Invocation.McpInvocationContext, coding),
        ),
        tool,
      ).toBe(true);
    }
    for (const allowed of ["matter_bot_routine_create", "list_scheduled_tasks"]) {
      expect(
        yield* gate({ target: allowed, method: "tools/call" }).pipe(
          Effect.provideService(Invocation.McpInvocationContext, botSession),
        ),
        allowed,
      ).toBe(true);
    }
  }),
);
