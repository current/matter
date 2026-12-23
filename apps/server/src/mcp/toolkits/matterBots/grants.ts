import { McpProviderSessions } from "@t3tools/provider-core/server/McpProviderSessions";
import {
  BOT_BLOCKED_SCHEDULE_TOOLS,
  channelAllowsCall,
  channelReplyTool,
  discussionTools,
  isBotRootedThread,
  restrictedBotTools,
} from "../../../orchestration-v2/BotProviderToolPolicy.ts";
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
  if (target.startsWith("matter_bot_telegram_")) return "telegram";
  if (target.startsWith("matter_bot_discord_")) return "discord";
  return null;
};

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
  if (
    !bot?.enabled ||
    bot.archivedAt ||
    bot.id !== binding.botId ||
    bot.mainThreadId !== matterBotMainThreadId(bot.id)
  )
    return false;
  return discussionTools(bot).includes(target);
};

const BOT_ORCHESTRATION_TOOLS = new Set([
  "orchestrator_capabilities",
  "delegate_task",
  "task_status",
  "task_cancel",
  "create_threads",
]);

/**
 * Restricts `"bot"` sessions to bot-appropriate Matter MCP toolkits, hiding coding-IDE
 * PR/worktree/design/cloud/tasks/theme/delegation noise unless explicitly granted by capability.
 */
export function botSessionAllowsTool(
  scope: Invocation.McpInvocationScope | undefined,
  target: string,
): boolean {
  if (scope?.thread?.sessionProfile !== "bot") return true;
  if (BOT_BLOCKED_SCHEDULE_TOOLS.has(target)) return false;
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
    target === "write_pull_request_guides" ||
    target === "read_pull_request_guide" ||
    target === "ci_logs" ||
    target === "ci_rerun" ||
    target.endsWith("_pull_request") ||
    target.endsWith("_pull_requests")
  ) {
    return scope.capabilities.has("pull-requests");
  }
  if (
    target.startsWith("issue_") ||
    target.endsWith("_issue") ||
    target.endsWith("_issues") ||
    target === "set_issue_state"
  ) {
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
  const sessions = yield* Effect.serviceOption(McpProviderSessions);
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
    const args = Predicate.hasProperty(payload, "arguments") ? payload.arguments : undefined;
    // A hidden nested target must not get tool_call's schema hint on rejection.
    let name = target;
    if (
      target === "tool_call" &&
      Predicate.hasProperty(args, "name") &&
      typeof args.name === "string"
    ) {
      name = args.name.trim();
    }
    if (!botSessionAllowsTool(scope, name)) return false;
    if (BOT_BLOCKED_SCHEDULE_TOOLS.has(name) && isBotRootedThread({ id: thread.threadId }))
      return false;
    if (thread.sessionProfile === "bot" && Option.isSome(sessions)) {
      const session = yield* sessions.value.read(thread.threadId);
      if (
        session?.providerSessionId !== thread.providerSessionId ||
        !session.botToolPolicy?.matterTools.includes(name)
      )
        return false;
    }
    if (thread.sessionProfile === "bot" && thread.threadId.startsWith("matter-bot-")) {
      const read =
        (method === "tools/list" && requestContext && restrictions.get(requestContext)) ||
        (yield* Effect.cached(bots.botTurnRestriction(thread.threadId)));
      if (method === "tools/list" && requestContext) restrictions.set(requestContext, read);
      const limit = yield* read.pipe(Effect.orElseSucceed(() => "daily" as const));
      if (typeof limit === "object") {
        if (method === "tools/list")
          return name === channelReplyTool(limit) || name === "matter_bot_remember";
        const input =
          target === "tool_call" && Predicate.hasProperty(args, "arguments")
            ? args.arguments
            : args;
        if (!channelAllowsCall(limit, name, input)) return false;
      } else if (limit && !restrictedBotTools(limit).includes(name)) return false;
    }
    if (thread.threadId.startsWith(MATTER_ROOM_THREAD_PREFIX)) {
      let bot: MatterBot | null;
      if (method === "tools/list") {
        const cached = requestContext && listing.get(requestContext);
        const read = cached ?? (yield* Effect.cached(activeBot(bots)));
        if (requestContext) listing.set(requestContext, read);
        bot = yield* read;
      } else {
        bot = yield* bots.botForThread(thread.threadId).pipe(Effect.orElseSucceed(() => null));
      }
      return discussionAllows(scope, bot, name);
    }
    if (method !== "tools/call") return true;
    // Gmail and Calendar mark outside results in the connector gate after the read succeeds.
    if (
      thread.sessionProfile === "bot" &&
      /^(?:preview_|matter_bot_(?:web_|email_|desktop|assignment_status)|matter_room_read)/.test(
        name,
      )
    ) {
      if (yield* bots.outsideContent(thread.threadId).pipe(Effect.isFailure)) return false;
    }
    const grant = grantFor(name);
    if (!grant) return true;
    return yield* bots.botForThread(thread.threadId).pipe(
      Effect.map((bot) => bot === null || (bot.enabled && bot.grants[grant] === true)),
      Effect.orElseSucceed(() => false),
    );
  });
});
