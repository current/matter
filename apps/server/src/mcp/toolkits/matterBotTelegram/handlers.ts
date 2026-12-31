import type * as Addons from "../../../bots/AddonConfigService.ts";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Effect from "effect/Effect";
import * as Service from "../../../matter/bots/MatterBotService.ts";
import * as Access from "../../McpToolAccess.ts";
import * as Invocation from "../../McpInvocationContext.ts";
import * as Cards from "../matterBotCards/handlers.ts";
import { MatterBotTelegramToolkit } from "./tools.ts";

const deny = (message: string) =>
  new OrchestratorMcpFailure({ code: "capability_denied", message });

/** The calling thread's bot, with the telegram grant. */
const own = Effect.gen(function* () {
  const service = yield* Service.MatterBotService;
  const scope = yield* Invocation.McpInvocationContext;
  const { thread } = yield* Invocation.requireThreadScope(scope, "Bot Telegram");
  const bot = yield* service
    .botForThread(thread.threadId)
    .pipe(Effect.mapError(() => deny("Bot Telegram: this bot is unavailable.")));
  if (!bot) return yield* deny("Bot Telegram works only in a Matter Bot's own chats.");
  if (!bot.enabled) return yield* deny("This bot is disabled.");
  if (bot.grants.telegram !== true) return yield* deny("This bot needs the Telegram grant.");
  return { bot, thread };
});

export const layer = Access.toLayer(MatterBotTelegramToolkit, {
  matter_bot_telegram_post: Access.actsAsCaller((input) =>
    Effect.gen(function* () {
      yield* own;
      return yield* Cards.postDraft({
        kind: "message_draft",
        payload: {
          channel: "telegram",
          conversation: input.conversation,
          where: `Telegram conversation ${input.conversation}`,
          text: input.text,
        },
      });
    }),
  ),
});

export const toolVisible =
  (addons: Pick<Addons.AddonConfigService["Service"], "isEnabled">) => () =>
    Effect.all([addons.isEnabled("matter-bots"), addons.isEnabled("matter-telegram")]).pipe(
      Effect.map(([bots, telegram]) => bots && telegram),
    );
