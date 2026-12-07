import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Service from "../../../matter/bots/MatterBotService.ts";
import * as Invocation from "../../McpInvocationContext.ts";

// Check on invocation too, including a tool discovered before its grant was revoked.
export const check = Effect.gen(function* () {
  const bots = yield* Service.MatterBotService;
  return Effect.fnUntraced(function* ({
    target,
    method,
  }: {
    readonly target: string;
    readonly method: string;
  }) {
    if (method !== "tools/call") return true;
    const thread = Option.getOrUndefined(
      yield* Effect.serviceOption(Invocation.McpInvocationContext),
    )?.thread;
    if (!thread) return true;
    // Memory upkeep may only use its memory tools (tool_call's own call is checked here too).
    if (
      target !== "tool_search" &&
      target !== "tool_call" &&
      (yield* bots
        .upkeepRefusesTool(thread.threadId, target)
        .pipe(Effect.orElseSucceed(() => true)))
    )
      return false;
    const grant = ["delegate_task", "t3_thread_launch", "create_threads"].includes(target)
      ? "delegate"
      : target.startsWith("preview_") || target.startsWith("t3_preview_")
        ? "browser"
        : target.startsWith("matter_bot_email_")
          ? "email"
          : target.startsWith("phone_call_")
            ? "phoneCalls"
            : target.startsWith("matter_bot_slack_")
              ? "slack"
              : null;
    if (!grant) return true;
    return yield* bots.botForThread(thread.threadId).pipe(
      Effect.map((bot) => bot === null || (bot.enabled && bot.grants[grant] === true)),
      Effect.orElseSucceed(() => false),
    );
  });
});
