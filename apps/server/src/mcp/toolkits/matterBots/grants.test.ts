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
            upkeepRefusesTool: () => Effect.succeed(false),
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
        "t3_project_read",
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
      expect(yield* projectCall("watch_pull_request", scope.thread!.threadId)).toBe(true);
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

it.effect("refuses memory upkeep every tool its turn may not use, at the call", () =>
  Effect.gen(function* () {
    const asked: string[] = [];
    const gate = yield* Grants.check.pipe(
      Effect.provide(
        Layer.mock(Service.MatterBotService)({
          botForThread: () => Effect.succeed(null),
          upkeepRefusesTool: (_thread, tool) =>
            Effect.sync(() => (asked.push(tool), !Service.UPKEEP_TOOLS.has(tool))),
        }),
      ),
    );
    const call = (target: string, method = "tools/call") =>
      gate({ target, method }).pipe(
        Effect.provideService(
          Invocation.McpInvocationContext,
          Invocation.McpInvocationContext.of({
            environmentId: EnvironmentId.make("host"),
            capabilities: new Set(["orchestration"]),
            issuedAt: 0,
            requestNamespace: "test",
            client: undefined,
            thread: {
              threadId: ThreadId.make("matter-bot-scout"),
              providerSessionId: "session",
              providerInstanceId: ProviderInstanceId.make("claudeAgent"),
            },
          }),
        ),
      );
    expect(yield* call("schedule_task")).toBe(false);
    expect(yield* call("t3_thread_send")).toBe(false);
    expect(yield* call("matter_bot_memory_write")).toBe(true);
    // tool_call's own call comes back through this check under the tool's name.
    expect(yield* call("tool_call")).toBe(true);
    expect(yield* call("tool_search")).toBe(true);
    expect(yield* call("schedule_task", "tools/list")).toBe(true);
    expect(asked).toEqual(["schedule_task", "t3_thread_send", "matter_bot_memory_write"]);
  }),
);
