import {
  MATTER_ROOM_THREAD_PREFIX,
  type MatterBot,
  matterBotMainThreadId,
  matterRoomThreadBinding,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Service from "../../../matter/bots/MatterBotService.ts";
import * as Invocation from "../../McpInvocationContext.ts";
import { activeBot } from "./handlers.ts";

const grantFor = (target: string): keyof MatterBot["grants"] | null => {
  if (["delegate_task", "t3_thread_launch", "create_threads"].includes(target)) return "delegate";
  if (target.startsWith("preview_") || target.startsWith("t3_preview_")) return "browser";
  if (target.startsWith("matter_bot_email_")) return "email";
  if (target.startsWith("phone_call_")) return "phoneCalls";
  if (target.startsWith("matter_bot_slack_")) return "slack";
  return null;
};

const outsideDiscussion = new Set([
  "orchestrator_capabilities",
  "delegate_task",
  "task_status",
  "task_cancel",
  "create_threads",
  "t3_background_wait",
  "t3_pending_request",
  "t3_queue",
  "t3_submit_output",
  "t3_worktree_handoff",
  "design_handoff",
  "schedule_task",
  "list_scheduled_tasks",
  "delete_scheduled_task",
  "run_scheduled_task_now",
]);

const discussionPermission = (target: string): boolean | "owner" | keyof MatterBot["grants"] => {
  if (
    outsideDiscussion.has(target) ||
    target.startsWith("t3_thread_") ||
    target.startsWith("t3_workflow") ||
    target.startsWith("claude_cloud_") ||
    target.startsWith("grok_bot_") ||
    target.startsWith("matter_artifact_")
  )
    return false;
  if (target.startsWith("matter_room_"))
    return [
      "matter_room_list",
      "matter_room_read",
      "matter_room_post",
      "matter_room_reply_file",
    ].includes(target)
      ? "messageBots"
      : false;
  if (target === "matter_bot_desktop") return "desktopApps";
  if (target.startsWith("matter_bot_telegram_")) return "telegram";
  if (target.startsWith("matter_bot_discord_")) return "discord";
  const grant = grantFor(target);
  if (grant) return grant;
  if (target.startsWith("matter_bot_"))
    return target === "matter_bot_artifact_create" ||
      target.startsWith("matter_bot_gmail_") ||
      target.startsWith("matter_bot_calendar_") ||
      target === "matter_bot_imessage_send"
      ? "owner"
      : false;
  return true;
};

// These project tools also accept an explicit Matter thread. Other tools (Gmail, design)
// use threadId for their own conversations.
const threadTargets = new Set([
  "t3_worktree_list",
  "link_issue",
  "unlink_issue",
  "list_thread_issues",
  "link_pull_request",
  "link_pull_requests",
  "unlink_pull_request",
  "unlink_pull_requests",
  "list_thread_pull_requests",
  "watch_pull_request",
  "unwatch_pull_request",
]);

// Discovery can precede a run. The handlers verify the session, run and membership at use.
export const discussionAllows = (
  scope: Invocation.McpInvocationScope | undefined,
  bot: MatterBot | null,
  target: string,
) => {
  const thread = scope?.thread;
  if (!thread?.threadId.startsWith(MATTER_ROOM_THREAD_PREFIX)) return true;
  const binding = matterRoomThreadBinding(thread.threadId);
  if (!binding || scope?.client || thread.subagent) return false;
  const permission = discussionPermission(target);
  if (typeof permission === "boolean") return permission;
  if (
    !bot?.enabled ||
    bot.archivedAt ||
    bot.id !== binding.botId ||
    bot.mainThreadId !== matterBotMainThreadId(bot.id)
  )
    return false;
  if (permission === "owner") return true;
  if (permission === "desktopApps" && !bot.grants.browser) return false;
  return bot.grants[permission] === true;
};

const BOT_ORCHESTRATION_TOOLS = new Set([
  "orchestrator_capabilities",
  "delegate_task",
  "task_status",
  "task_cancel",
  "create_threads",
]);

const BOT_ISSUE_TOOLS = new Set(["link_issue", "unlink_issue", "list_thread_issues"]);

/**
 * Restricts `"bot"` sessions to bot-appropriate Matter MCP toolkits, hiding coding-IDE
 * PR/worktree/design/cloud/tasks/theme/delegation noise unless explicitly granted by capability.
 */
export function botSessionAllowsTool(
  scope: Invocation.McpInvocationScope | undefined,
  target: string,
): boolean {
  if (scope?.thread?.sessionProfile !== "bot") return true;
  if (
    target.startsWith("claude_cloud_") ||
    target.startsWith("design_") ||
    target.startsWith("t3_theme_") ||
    target.startsWith("matter_task_") ||
    target.startsWith("matter_artifact_") ||
    target.startsWith("t3_workflow") ||
    target.startsWith("t3_project_") ||
    target.startsWith("t3_environment_") ||
    target.startsWith("t3_preview_") ||
    target.startsWith("grok_bot_")
  ) {
    return false;
  }
  if (target.startsWith("t3_worktree_")) return scope.capabilities.has("worktree");
  if (
    target.startsWith("pull_request_") ||
    target === "ci_logs" ||
    target === "ci_rerun" ||
    target.endsWith("_pull_request") ||
    target.endsWith("_pull_requests")
  ) {
    return scope.capabilities.has("pull-requests");
  }
  if (target.startsWith("issue_") || BOT_ISSUE_TOOLS.has(target)) {
    return scope.capabilities.has("issues");
  }
  if (BOT_ORCHESTRATION_TOOLS.has(target) || target.startsWith("t3_thread_")) {
    return scope.capabilities.has("orchestration");
  }
  if (target.startsWith("preview_")) return scope.capabilities.has("preview");
  if (target.startsWith("device_")) return scope.capabilities.has("device");
  if (target === "t3_background_wait") return scope.capabilities.has("background-wait");
  return true;
}

// Check on invocation too, including a tool discovered before its grant was revoked.
export const check = Effect.gen(function* () {
  const bots = yield* Service.MatterBotService;
  // Visibility runs once per registration. Share the owner lookup only inside one list request.
  const listing = new WeakMap<object, Effect.Effect<MatterBot | null>>();
  const restrictions = new WeakMap<object, ReturnType<typeof bots.botTurnRestriction>>();
  return Effect.fnUntraced(function* ({
    target,
    method,
    payload,
    requestContext,
  }: {
    readonly target: string;
    readonly method: string;
    readonly payload?: unknown;
    readonly requestContext?: object;
  }) {
    if (method !== "tools/call" && method !== "tools/list") return true;
    const scope = Option.getOrUndefined(
      yield* Effect.serviceOption(Invocation.McpInvocationContext),
    );
    if (!scope?.thread) return true;
    const { thread } = scope;
    let args = Predicate.hasProperty(payload, "arguments") ? payload.arguments : undefined;
    // A hidden nested target must not get tool_call's schema hint on rejection.
    let name = target;
    if (
      target === "tool_call" &&
      Predicate.hasProperty(args, "name") &&
      typeof args.name === "string"
    ) {
      name = args.name.trim();
      args = Predicate.hasProperty(args, "arguments") ? args.arguments : undefined;
    }
    if (!botSessionAllowsTool(scope, name)) return false;
    if (thread.sessionProfile === "bot" && thread.threadId.startsWith("matter-bot-")) {
      const read =
        (method === "tools/list" && requestContext && restrictions.get(requestContext)) ||
        (yield* Effect.cached(bots.botTurnRestriction(thread.threadId)));
      if (method === "tools/list" && requestContext) restrictions.set(requestContext, read);
      const limit = yield* read.pipe(Effect.orElseSucceed(() => "daily" as const));
      if (
        limit &&
        name !== "matter_bot_ask" &&
        !(limit === "created" && name === "matter_bot_update")
      )
        return false;
    }
    const discussion = thread.threadId.startsWith(MATTER_ROOM_THREAD_PREFIX);
    if (discussion) {
      if (
        threadTargets.has(name) &&
        ((Predicate.hasProperty(args, "threadId") && args.threadId !== thread.threadId) ||
          (Predicate.hasProperty(args, "environmentId") &&
            args.environmentId !== scope.environmentId))
      )
        return false;
      let bot: MatterBot | null = null;
      if (typeof discussionPermission(name) !== "boolean") {
        if (method === "tools/list") {
          const cached = requestContext && listing.get(requestContext);
          const read = cached ?? (yield* Effect.cached(activeBot(bots)));
          if (requestContext) listing.set(requestContext, read);
          bot = yield* read;
        } else {
          bot = yield* bots.botForThread(thread.threadId).pipe(Effect.orElseSucceed(() => null));
        }
      }
      if (!discussionAllows(scope, bot, name)) return false;
    }
    if (method !== "tools/call") return true;
    const grant = grantFor(target);
    if (discussion || !grant) return true;
    return yield* bots.botForThread(thread.threadId).pipe(
      Effect.map((bot) => bot === null || (bot.enabled && bot.grants[grant] === true)),
      Effect.orElseSucceed(() => false),
    );
  });
});
