import type * as Addons from "../../../bots/AddonConfigService.ts";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Effect from "effect/Effect";
import * as Service from "../../../matter/bots/MatterBotService.ts";
import { MatterBotSlackService } from "../../../matter/bots/slack/MatterBotSlackService.ts";
import * as Access from "../../McpToolAccess.ts";
import * as Invocation from "../../McpInvocationContext.ts";
import * as Cards from "../matterBotCards/handlers.ts";
import { MatterBotSlackToolkit } from "./tools.ts";

const deny = (message: string) =>
  new OrchestratorMcpFailure({ code: "capability_denied", message });

/** The calling thread's bot, with the slack grant. */
const own = Effect.gen(function* () {
  const service = yield* Service.MatterBotService;
  const scope = yield* Invocation.McpInvocationContext;
  const { thread } = yield* Invocation.requireThreadScope(scope, "Bot Slack");
  const bot = yield* service
    .botForThread(thread.threadId)
    .pipe(Effect.mapError(() => deny("Bot Slack: this bot is unavailable.")));
  if (!bot) return yield* deny("Bot Slack works only in a Matter Bot's own chats.");
  if (!bot.enabled) return yield* deny("This bot is disabled.");
  if (bot.grants.slack !== true) return yield* deny("This bot needs the Slack grant.");
  return { bot, thread };
});

const whereOf = (channel: string, threadTs: string | undefined) =>
  `${channel.startsWith("#") || /^[CGD][A-Z0-9]+$/.test(channel) ? channel : `#${channel}`}${threadTs ? " (in a thread)" : ""}`;

export const layer = Access.toLayer(MatterBotSlackToolkit, {
  matter_bot_slack_post: Access.actsAsCaller((input) =>
    Effect.gen(function* () {
      yield* own;
      const slack = yield* Effect.serviceOption(MatterBotSlackService);
      const label =
        slack._tag === "Some"
          ? yield* slack.value.labelOf(input.channel).pipe(Effect.orElseSucceed(() => null))
          : null;
      return yield* Cards.postDraft({
        kind: "message_draft",
        payload: {
          channel: "slack",
          conversation: input.channel,
          ...(input.threadTs ? { threadTs: input.threadTs } : {}),
          where: label
            ? `${label}${input.threadTs ? " (in a thread)" : ""}`
            : whereOf(input.channel, input.threadTs),
          text: input.text,
        },
      });
    }),
  ),
});

export const toolVisible =
  (addons: Pick<Addons.AddonConfigService["Service"], "isEnabled">) => () =>
    Effect.all([addons.isEnabled("matter-bots"), addons.isEnabled("matter-slack")]).pipe(
      Effect.map(([bots, slack]) => bots && slack),
    );
