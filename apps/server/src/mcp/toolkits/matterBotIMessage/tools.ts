import { TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";
import * as Cards from "../../../matter/bots/cards/MatterBotCardService.ts";
import { MatterBotIMessage } from "../../../matter/bots/imessage/MatterBotIMessageService.ts";
import { MatterBotService } from "../../../matter/bots/MatterBotService.ts";
import { ThreadManagementService } from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Invocation from "../../McpInvocationContext.ts";
import { DraftCardResultFields } from "../matterBotCards/tools.ts";

export const toolkit = Toolkit.make(
  Tool.make("matter_bot_imessage_send", {
    description:
      "Send an iMessage as your bot. To reply in the original chat, use the replyTo value from the incoming iMessage. For a new conversation, use an allowed phone number or email in handle. Supply exactly one destination. This posts a draft card in your chat and sends nothing, whatever the chat's access; the user edits it if they like and sends it from the card. Never ask a yes/no confirm for it: the card is the approval, and the user can edit it there. End your turn after calling it.",
    parameters: Schema.Struct({
      handle: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(254))),
      replyTo: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/))),
      text: TrimmedNonEmptyString.check(Schema.isMaxLength(28000)),
    }),
    // `draft_card` is the answer now; the other statuses are from older hosts.
    success: Schema.Struct({
      status: Schema.Literals([
        "sent",
        "pending",
        "declined",
        "draft_card",
        "sent_by_rule",
        "send_failed",
      ]),
      note: Schema.optionalKey(Schema.String),
      ...DraftCardResultFields,
    }),
    failure: OrchestratorMcpFailure,
    failureMode: "return",
    dependencies: [
      Cards.MatterBotCardService,
      MatterBotIMessage,
      MatterBotService,
      ThreadManagementService,
      Invocation.McpInvocationContext,
    ],
  }).annotate(McpSchema.EnabledWhen, Invocation.hiddenFromOutsideClients),
);
