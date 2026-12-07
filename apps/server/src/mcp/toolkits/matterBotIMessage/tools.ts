import { OrchestratorMcpFailure, TrimmedNonEmptyString } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";
import { MatterBotIMessage } from "../../../matter/bots/imessage/MatterBotIMessageService.ts";
import { MatterBotService } from "../../../matter/bots/MatterBotService.ts";
import { ThreadManagementService } from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Invocation from "../../McpInvocationContext.ts";

export const toolkit = Toolkit.make(
  Tool.make("matter_bot_imessage_send", {
    description:
      "Send an iMessage as your bot. To reply in the original chat, use the replyTo value from the incoming iMessage. For a new conversation, use an allowed phone number or email in handle. Supply exactly one destination. Unless the chat has full access, the user approves the exact text and destination.",
    parameters: Schema.Struct({
      handle: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(254))),
      replyTo: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/))),
      text: TrimmedNonEmptyString.check(Schema.isMaxLength(28000)),
    }),
    success: Schema.Struct({ status: Schema.Literals(["sent", "pending", "declined"]) }),
    failure: OrchestratorMcpFailure,
    failureMode: "return",
    dependencies: [
      MatterBotIMessage,
      MatterBotService,
      ThreadManagementService,
      Invocation.McpInvocationContext,
    ],
  }).annotate(McpSchema.EnabledWhen, Invocation.hiddenFromOutsideClients),
);
