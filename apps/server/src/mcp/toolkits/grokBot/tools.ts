import { TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import { BotActivityState } from "@t3tools/contracts/matterBots";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Schema from "effect/Schema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as BotsPlatformService from "../../../bots/BotsPlatformService.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

// Matter fork: agents talk to the user's Grok Bot teammates. Listed only while the grok-bot add-on is on.

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    BotsPlatformService.BotsPlatformService,
  ],
};

const GROK_BOT_SEND_MAX_LENGTH = 8_000;
const GROK_BOT_READ_MAX_LIMIT = 50;
const GROK_BOT_WAIT_MAX_SECONDS = 300;

const BotId = TrimmedNonEmptyString.annotate({ description: "From grok_bot_list." });

export const GrokBotSummary = Schema.Struct({
  botId: Schema.String,
  name: Schema.String,
  description: Schema.NullOr(Schema.String),
  state: BotActivityState,
  unread: Schema.Number,
  lastMessage: Schema.NullOr(Schema.String),
  lastActivityAt: Schema.NullOr(Schema.String),
});

export const GrokBotMessageSummary = Schema.Struct({
  id: Schema.String,
  from: Schema.Literals(["user", "matter-agent", "bot", "other-bot", "system"]),
  text: Schema.String,
  at: Schema.String,
});

const ListTool = Tool.make("grok_bot_list", {
  ...shared,
  description: "List the user's Grok Bot teammates (Bots), each with its state and latest message.",
  success: Schema.Struct({ bots: Schema.Array(GrokBotSummary) }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const ReadTool = Tool.make("grok_bot_read", {
  ...shared,
  description: "Read a Grok Bot's recent messages, oldest first.",
  parameters: Schema.Struct({
    botId: BotId,
    limit: Schema.optionalKey(
      Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: GROK_BOT_READ_MAX_LIMIT })).annotate(
        { description: "Default 10." },
      ),
    ),
  }),
  success: Schema.Struct({
    state: BotActivityState,
    messages: Schema.Array(GrokBotMessageSummary),
  }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const SendTool = Tool.make("grok_bot_send", {
  ...shared,
  description:
    'Message a Grok Bot in the user\'s Grok Bot app and wait for its reply. It is labelled as from a Matter agent. `status: "working"` means it is still replying: read it later with grok_bot_read.',
  parameters: Schema.Struct({
    botId: BotId,
    text: TrimmedNonEmptyString.check(Schema.isMaxLength(GROK_BOT_SEND_MAX_LENGTH)),
    waitSeconds: Schema.optionalKey(
      Schema.Int.check(
        Schema.isBetween({ minimum: 0, maximum: GROK_BOT_WAIT_MAX_SECONDS }),
      ).annotate({ description: "Default 120; 0 sends without waiting." }),
    ),
  }),
  success: Schema.Struct({
    status: Schema.Literals(["replied", "working", "waiting_for_user", "error", "sent"]),
    reply: Schema.Array(GrokBotMessageSummary),
  }),
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false);

export const GrokBotToolkit = Toolkit.make(ListTool, ReadTool, SendTool);
