import { OrchestratorMcpFailure, TrimmedNonEmptyString } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";
import * as Telegram from "../../../matter/bots/telegram/MatterBotTelegramService.ts";
import * as Service from "../../../matter/bots/MatterBotService.ts";
import * as Threads from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Invocation from "../../McpInvocationContext.ts";

export const MatterBotTelegramPostResult = Schema.Struct({
  status: Schema.Literals(["posted", "pending", "declined"]),
  conversation: Schema.optionalKey(Schema.String),
  externalId: Schema.optionalKey(Schema.String),
  note: Schema.String,
});

/** Your own bot posting in Telegram. Listed while Bot Telegram is on; needs the bot's telegram grant. */
export const MatterBotTelegramToolkit = Toolkit.make(
  Tool.make("matter_bot_telegram_post", {
    failure: OrchestratorMcpFailure,
    failureMode: "return",
    dependencies: [
      Telegram.MatterBotTelegramService,
      Service.MatterBotService,
      Threads.ThreadManagementService,
      Invocation.McpInvocationContext,
    ],
    description:
      "Post a message in Telegram as your own bot, in a conversation that has reached the bot. Your reply to a Telegram message is posted for you; use this only to post somewhere else. The user approves the exact message first; nothing is posted if they decline or can't be asked.",
    parameters: Schema.Struct({
      conversation: TrimmedNonEmptyString.check(Schema.isMaxLength(80)),
      text: TrimmedNonEmptyString.check(Schema.isMaxLength(40_000)),
    }),
    success: MatterBotTelegramPostResult,
  }).annotate(McpSchema.EnabledWhen, Invocation.hiddenFromOutsideClients),
);
