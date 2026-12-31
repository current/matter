import type {
  OrchestrationV2ConversationMessage,
  OrchestrationV2ExecutionNode,
  OrchestrationV2PlanArtifact,
  OrchestrationV2Run,
  OrchestrationV2RunAttempt,
  OrchestrationV2RuntimeRequest,
  OrchestrationV2Subagent,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { resolveT3McpToolId } from "@t3tools/shared/t3McpToolPresentation";
import { htmlRenderFromToolItem, sentMessageFromToolItem } from "@t3tools/shared/toolOutput";

/**
 * What a link that hides earlier messages sends of each record, by name. The host writes old work
 * into new records (a restart's lost tasks on the next run, a report's threads), so a field or an
 * item type added later stays hidden until someone adds it here.
 */
type Item = OrchestrationV2TurnItem;
type ItemOf<Type extends Item["type"]> = Extract<Item, { readonly type: Type }>;

const ITEM_BASE = [
  "id",
  "threadId",
  "runId",
  "nodeId",
  "providerThreadId",
  "providerTurnId",
  "nativeItemRef",
  "parentItemId",
  "ordinal",
  "status",
  "title",
  "startedAt",
  "completedAt",
  "updatedAt",
  "type",
  "toolNonExecutionKind",
  "toolSurface",
  "toolIcon",
  "toolSource",
] as const satisfies ReadonlyArray<keyof Item>;

const ITEM_FIELDS: {
  readonly [Type in Item["type"]]?: ReadonlyArray<keyof ItemOf<Type>>;
} = {
  user_message: [
    "createdBy",
    "creationSource",
    "messageId",
    "hidden",
    "inputIntent",
    "steerUnread",
    "text",
    "context",
    "attachments",
  ],
  notification: ["source", "outcome", "summary", "detail"],
  assistant_message: [
    "phase",
    "delivery",
    "messageId",
    "text",
    "attachments",
    "mediaSizes",
    "streaming",
  ],
  reasoning: ["text", "streaming"],
  proposed_plan: ["planId", "markdown", "streaming"],
  todo_list: ["planId", "steps"],
  user_input_request: ["requestId", "questions", "questionAnswer", "responseMode"],
  approval_request: [
    "requestId",
    "requestKind",
    "prompt",
    "reason",
    "fullAccessOverride",
    "appName",
    "options",
  ],
  file_change: ["fileName", "additions", "deletions", "operation", "changes"],
  command_execution: [
    "input",
    "savedOutputPath",
    "description",
    "output",
    "outputIndicatesFailure",
    "exitCode",
    "monitor",
  ],
  file_search: ["pattern", "results"],
  web_search: ["patterns", "results"],
  run_interrupt_request: ["message", "stoppedByGuest", "unresponsiveAt"],
  run_interrupt_result: ["message"],
  error: ["failure", "retry"],
  subagent: [
    "subagentId",
    "origin",
    "driver",
    "providerInstanceId",
    "childThreadId",
    "prompt",
    "progress",
    "result",
  ],
  dynamic_tool: [
    "toolName",
    "viewedImagePath",
    "viewedImageDimensions",
    "input",
    "output",
    "outputExpired",
  ],
};

export const isBlindItemType = (type: Item["type"]) => ITEM_FIELDS[type] !== undefined;

function pick<Record extends object>(record: Record, keys: ReadonlyArray<PropertyKey>): Record {
  return Object.fromEntries(
    keys.flatMap((key) => (key in record ? [[key, record[key as keyof Record]]] : [])),
  ) as Record;
}

// Matter's own tools, by the server's name in any provider's spelling or by a bare name's family.
const HOST_TOOL =
  /t3[-_]?code|(?:^|_)(?:matter|t3|phone_call|claude_cloud|grok_bot|orchestrator|delegate|task)_/i;
// These read back what the chat already holds: its task list, or the output of older work.
const READS_BACK = /^(?:Task(?:Create|Update|List|Get|Output)|Todo\w*|update_plan|BashOutput)$/i;

export function pickItem(item: Item): Item {
  const picked = pick(item, [...ITEM_BASE, ...(ITEM_FIELDS[item.type] ?? [])]);
  if (picked.type !== "dynamic_tool" || picked.toolName === null) return picked;
  const hostTool = HOST_TOOL.test(picked.toolName) || resolveT3McpToolId(picked.toolName) !== null;
  if (!hostTool && !READS_BACK.test(picked.toolName)) return picked;
  if (htmlRenderFromToolItem(picked) || sentMessageFromToolItem(picked) !== undefined)
    return picked;
  const { output: _output, ...call } = picked;
  return hostTool ? call : { ...call, input: {} };
}

const picker =
  <Record extends object>(...keys: ReadonlyArray<keyof Record>) =>
  (record: Record) =>
    pick(record, keys);

export const pickRun = picker<OrchestrationV2Run>(
  "id",
  "threadId",
  "ordinal",
  "providerInstanceId",
  "modelSelection",
  "providerThreadId",
  "userMessageId",
  "rootNodeId",
  "activeAttemptId",
  "status",
  "queueHeld",
  "requestedAt",
  "startedAt",
  "completedAt",
  "checkpointId",
  "contextHandoffId",
  "workStartedAt",
);

export const pickAttempt = picker<OrchestrationV2RunAttempt>(
  "id",
  "runId",
  "attemptOrdinal",
  "rootNodeId",
  "providerInstanceId",
  "providerThreadId",
  "providerTurnId",
  "reason",
  "status",
  "startedAt",
  "completedAt",
);

export const pickNode = picker<OrchestrationV2ExecutionNode>(
  "id",
  "threadId",
  "runId",
  "parentNodeId",
  "rootNodeId",
  "kind",
  "status",
  "countsForRun",
  "providerThreadId",
  "providerTurnId",
  "nativeItemRef",
  "runtimeRequestId",
  "checkpointScopeId",
  "startedAt",
  "completedAt",
);

export const pickSubagent = picker<OrchestrationV2Subagent>(
  "id",
  "threadId",
  "runId",
  "parentNodeId",
  "origin",
  "createdBy",
  "driver",
  "providerInstanceId",
  "providerThreadId",
  "childThreadId",
  "nativeTaskRef",
  "prompt",
  "title",
  "model",
  "modelSelection",
  "executedModel",
  "status",
  "parked",
  "progress",
  "workflow",
  "result",
  "startedAt",
  "completedAt",
  "updatedAt",
);

export const pickRequest = picker<OrchestrationV2RuntimeRequest>(
  "id",
  "nodeId",
  "providerTurnId",
  "nativeRequestRef",
  "kind",
  "status",
  "responseCapability",
  "createdAt",
  "resolvedAt",
  "decision",
  "answers",
);

export const pickMessage = picker<OrchestrationV2ConversationMessage>(
  "createdBy",
  "creationSource",
  "hidden",
  "id",
  "threadId",
  "runId",
  "nodeId",
  "role",
  "text",
  "context",
  "attachments",
  "mediaSizes",
  "streaming",
  "createdAt",
  "updatedAt",
);

export const pickPlan = (plan: OrchestrationV2PlanArtifact): OrchestrationV2PlanArtifact =>
  pick(plan, [
    "id",
    "threadId",
    "runId",
    "nodeId",
    "status",
    "detailInTurnItem",
    "kind",
    ...(plan.kind === "todo_list" ? ["steps"] : ["markdown"]),
  ]);
