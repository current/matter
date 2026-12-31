import { TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";
import * as Cards from "../../../matter/bots/cards/MatterBotCardService.ts";
import * as Discord from "../../../matter/bots/discord/MatterBotDiscordService.ts";
import * as Service from "../../../matter/bots/MatterBotService.ts";
import * as Threads from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Invocation from "../../McpInvocationContext.ts";
import { DraftCardResultFields } from "../matterBotCards/tools.ts";

export const MatterBotDiscordPostResult = Schema.Struct({
  status: Schema.Literals([
    "posted",
    "pending",
    "declined",
    "draft_card",
    "sent_by_rule",
    "send_failed",
  ]),
  conversation: Schema.optionalKey(Schema.String),
  externalId: Schema.optionalKey(Schema.String),
  note: Schema.String,
  ...DraftCardResultFields,
});

/** Your own bot posting in Discord. Listed while Bot Discord is on; needs the bot's discord grant. */
export const MatterBotDiscordToolkit = Toolkit.make(
  Tool.make("matter_bot_discord_post", {
    failure: OrchestratorMcpFailure,
    failureMode: "return",
    dependencies: [
      Cards.MatterBotCardService,
      Discord.MatterBotDiscordService,
      Service.MatterBotService,
      Threads.ThreadManagementService,
      Invocation.McpInvocationContext,
    ],
    description:
      "Post a message in Discord as your own bot, in a conversation that has reached the bot. Also the way to answer a Discord message: nothing is posted for you. This posts a draft card in your chat and sends nothing; the user edits it if they like and sends it from the card. Never ask a yes/no confirm for it: the card is the approval, and the user can edit it there. End your turn after calling it.",
    parameters: Schema.Struct({
      conversation: TrimmedNonEmptyString.check(Schema.isMaxLength(80)),
      text: TrimmedNonEmptyString.check(Schema.isMaxLength(40_000)),
    }),
    success: MatterBotDiscordPostResult,
  }).annotate(McpSchema.EnabledWhen, Invocation.hiddenFromOutsideClients),
);
