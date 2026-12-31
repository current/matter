import { ThreadId, TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import {
  MATTER_ORCHESTRATOR_NOTE_MAX_LENGTH,
  MatterOrchestratorAskState,
  MatterOrchestratorAskUpdateState,
} from "@t3tools/contracts/matterOrchestrator";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as MatterOrchestratorService from "../../../matter/orchestrator/MatterOrchestratorService.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

// Matter fork: an Orchestrate thread's ledger of the user's asks, and turning the mode on.

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    MatterOrchestratorService.MatterOrchestratorService,
  ],
};

export const MatterAskSummary = Schema.Struct({
  messageId: Schema.String,
  text: Schema.String,
  state: MatterOrchestratorAskState,
  taskId: Schema.NullOr(Schema.String),
  childThreadId: Schema.NullOr(Schema.String),
  note: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
});

const ListTool = Tool.make("matter_ask_list", {
  ...shared,
  description:
    "List this orchestrator thread's ledger of the user's asks, one per message they sent. Done and dropped asks only with `includeClosed`.",
  parameters: Schema.Struct({ includeClosed: Schema.optionalKey(Schema.Boolean) }),
  success: Schema.Struct({ asks: Schema.Array(MatterAskSummary) }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const UpdateTool = Tool.make("matter_ask_update", {
  ...shared,
  description:
    "Record where one of the user's asks stands: planned (note: when you will start it), delegated (with the delegate_task taskId), waiting_on_user (note: the question), done (note: one-line outcome) or dropped (note: why).",
  parameters: Schema.Struct({
    messageId: TrimmedNonEmptyString,
    state: MatterOrchestratorAskUpdateState,
    taskId: Schema.optionalKey(Schema.NullOr(TrimmedNonEmptyString)),
    childThreadId: Schema.optionalKey(Schema.NullOr(ThreadId)),
    note: Schema.optionalKey(
      Schema.String.check(Schema.isMaxLength(MATTER_ORCHESTRATOR_NOTE_MAX_LENGTH)),
    ),
  }),
  success: Schema.Struct({ ask: MatterAskSummary }),
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const OrchestrateTool = Tool.make("matter_thread_orchestrate", {
  ...shared,
  description:
    "Turn Orchestrate mode on or off for a thread you launched: its agent then plans and delegates instead of editing files, and keeps a ledger of the user's asks. Not for your own thread.",
  parameters: Schema.Struct({ threadId: ThreadId, enabled: Schema.Boolean }),
  success: Schema.Struct({ threadId: Schema.String, enabled: Schema.Boolean }),
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromSubagents);

export const MatterOrchestratorToolkit = Toolkit.make(ListTool, UpdateTool, OrchestrateTool);

/** Ledger tools show only in a thread in Orchestrate mode. */
export const isAskLedgerTool = (name: string) =>
  name === "matter_ask_list" || name === "matter_ask_update";
