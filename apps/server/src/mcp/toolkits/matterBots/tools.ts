import {
  MatterBot,
  MatterBotWithActivity,
  MatterBotCreateRequest,
  MatterBotMemoryFile,
  MatterBotMessageResult,
  MatterBotMemoryWriteRequest,
  OrchestratorMcpFailure,
  TrimmedNonEmptyString,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";
import * as Service from "../../../matter/bots/MatterBotService.ts";
import * as Store from "../../../matter/bots/MatterBotStore.ts";
import * as Threads from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Invocation from "../../McpInvocationContext.ts";
const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    Service.MatterBotService,
    Store.MatterBotStore,
    Threads.ThreadManagementService,
    Invocation.McpInvocationContext,
  ],
};
export const MatterBotsToolkit = Toolkit.make(
  Tool.make("matter_bot_list", {
    ...shared,
    description: "List Matter Bot teammates on this environment with their IDs and activity.",
    success: Schema.Struct({
      bots: Schema.Array(
        Schema.Struct({
          id: MatterBot.fields.id,
          handle: MatterBot.fields.handle,
          name: MatterBot.fields.name,
          activity: MatterBotWithActivity.fields.activity,
          mainThreadId: MatterBot.fields.mainThreadId,
        }),
      ),
    }),
  }).annotate(Tool.Readonly, true),
  Tool.make("matter_bot_message", {
    ...shared,
    description:
      "Send a message from this thread to a Matter Bot's main conversation. Get its ID with matter_bot_list.",
    parameters: Schema.Struct({
      botId: MatterBot.fields.id,
      text: TrimmedNonEmptyString.check(Schema.isMaxLength(32000)),
    }),
    success: MatterBotMessageResult,
  }).annotate(McpSchema.EnabledWhen, Invocation.hiddenFromOutsideClients),
  Tool.make("matter_bot_memory_read", {
    ...shared,
    description: "Read a Markdown file in your own bot's memory. Use its sha256 when saving edits.",
    parameters: Schema.Struct({ path: TrimmedNonEmptyString }),
    success: Schema.Struct({ file: MatterBotMemoryFile, content: Schema.String }),
  })
    .annotate(Tool.Readonly, true)
    .annotate(McpSchema.EnabledWhen, Invocation.hiddenFromOutsideClients),
  Tool.make("matter_bot_memory_write", {
    ...shared,
    description:
      "Save Markdown in your own bot's memory. Pass the sha256 you read, or null to create a new file. Read again on conflict.",
    parameters: MatterBotMemoryWriteRequest,
    success: MatterBotMemoryFile,
  }).annotate(McpSchema.EnabledWhen, Invocation.hiddenFromOutsideClients),
  Tool.make("matter_bot_create", {
    ...shared,
    description:
      "Hatch a Matter Bot after the user approves its identity, model and grants. Requires your bot's createBots grant.",
    parameters: MatterBotCreateRequest,
    success: Schema.Struct({ bot: MatterBot }),
  }).annotate(McpSchema.EnabledWhen, Invocation.hiddenFromOutsideClients),
);
