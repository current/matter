import {
  MatterBot,
  MatterBotWithActivity,
  MatterBotCreateRequest,
  MatterBotMemoryFile,
  MatterBotMessageResult,
  MatterBotMemoryWriteRequest,
  MatterRoutineTriggerInput,
  OrchestratorMcpFailure,
  ScheduledTask,
  ScheduledTaskUpsertSchedule,
  TrimmedNonEmptyString,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";
import * as Service from "../../../matter/bots/MatterBotService.ts";
import * as Store from "../../../matter/bots/MatterBotStore.ts";
import * as Threads from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Tasks from "../../../scheduledTasks/ScheduledTaskService.ts";
import * as Invocation from "../../McpInvocationContext.ts";
/** A routine a bot proposes for itself; the user approves this exact value. */
export const MatterBotRoutineCreateRequest = Schema.Struct({
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(120)),
  prompt: TrimmedNonEmptyString.check(Schema.isMaxLength(32000)),
  schedule: ScheduledTaskUpsertSchedule,
  /** A watch needs an interval schedule; an event routine a webhook schedule with no signature. */
  matterTrigger: Schema.optionalKey(MatterRoutineTriggerInput),
});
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
  Tool.make("matter_bot_routine_create", {
    ...shared,
    dependencies: [...shared.dependencies, Tasks.ScheduledTaskService],
    description:
      "Propose a routine that runs in your own bot's chat: on a schedule, when a watched page or JSON value changes (interval schedule plus a watch trigger, 15 minutes at least), on a Matter event (webhook schedule without a signature plus an event trigger), or on an authenticated webhook. The user approves the exact proposal.",
    parameters: MatterBotRoutineCreateRequest,
    success: Schema.Struct({ task: ScheduledTask }),
  }).annotate(McpSchema.EnabledWhen, Invocation.hiddenFromOutsideClients),
);
