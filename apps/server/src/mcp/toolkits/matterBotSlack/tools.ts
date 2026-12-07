import { OrchestratorMcpFailure, TrimmedNonEmptyString } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";
import * as Slack from "../../../matter/bots/slack/MatterBotSlackService.ts";
import * as Service from "../../../matter/bots/MatterBotService.ts";
import * as Threads from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Invocation from "../../McpInvocationContext.ts";

export const MatterBotSlackPostResult = Schema.Struct({
  status: Schema.Literals(["posted", "pending", "declined"]),
  channel: Schema.optionalKey(Schema.String),
  ts: Schema.optionalKey(Schema.String),
  note: Schema.String,
});

/** Your own bot posting in Slack. Listed while Bot Slack is on; needs the bot's slack grant. */
export const MatterBotSlackToolkit = Toolkit.make(
  Tool.make("matter_bot_slack_post", {
    failure: OrchestratorMcpFailure,
    failureMode: "return",
    dependencies: [
      Slack.MatterBotSlackService,
      Service.MatterBotService,
      Threads.ThreadManagementService,
      Invocation.McpInvocationContext,
    ],
    description:
      "Post a message in Slack as your own bot, in a channel the Matter app is in (#name or channel id), optionally in a thread (threadTs). Your reply to a Slack message is posted for you; use this only to post somewhere else. The user approves the exact message first; nothing is posted if they decline or can't be asked.",
    parameters: Schema.Struct({
      channel: TrimmedNonEmptyString.check(Schema.isMaxLength(80)),
      text: TrimmedNonEmptyString.check(Schema.isMaxLength(40_000)),
      threadTs: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(32))),
    }),
    success: MatterBotSlackPostResult,
  }).annotate(McpSchema.EnabledWhen, Invocation.hiddenFromOutsideClients),
);
