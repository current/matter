import { TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";
import * as Cards from "../../../matter/bots/cards/MatterBotCardService.ts";
import * as Slack from "../../../matter/bots/slack/MatterBotSlackService.ts";
import * as Service from "../../../matter/bots/MatterBotService.ts";
import * as Threads from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Invocation from "../../McpInvocationContext.ts";
import { DraftCardResultFields } from "../matterBotCards/tools.ts";

/** `draft_card`: posted as a card the user sends from; the other statuses are from older hosts. */
export const MatterBotSlackPostResult = Schema.Struct({
  status: Schema.Literals([
    "posted",
    "pending",
    "declined",
    "draft_card",
    "sent_by_rule",
    "send_failed",
  ]),
  channel: Schema.optionalKey(Schema.String),
  ts: Schema.optionalKey(Schema.String),
  note: Schema.String,
  ...DraftCardResultFields,
});

/** Your own bot posting in Slack. Listed while Bot Slack is on; needs the bot's slack grant. */
export const MatterBotSlackToolkit = Toolkit.make(
  Tool.make("matter_bot_slack_post", {
    failure: OrchestratorMcpFailure,
    failureMode: "return",
    dependencies: [
      Cards.MatterBotCardService,
      Slack.MatterBotSlackService,
      Service.MatterBotService,
      Threads.ThreadManagementService,
      Invocation.McpInvocationContext,
    ],
    description:
      "Post a message in Slack as your own bot, in a channel the Matter app is in (#name or channel id), optionally in a thread (threadTs). Also the way to answer a Slack message: nothing is posted for you. This posts a draft card in your chat and sends nothing; the user edits it if they like and sends it from the card. Never ask a yes/no confirm for it: the card is the approval, and the user can edit it there. End your turn after calling it.",
    parameters: Schema.Struct({
      channel: TrimmedNonEmptyString.check(Schema.isMaxLength(80)),
      text: TrimmedNonEmptyString.check(Schema.isMaxLength(40_000)),
      threadTs: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(32))),
    }),
    success: MatterBotSlackPostResult,
  }).annotate(McpSchema.EnabledWhen, Invocation.hiddenFromOutsideClients),
);
