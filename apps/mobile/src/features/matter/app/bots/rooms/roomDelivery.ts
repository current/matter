import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type {
  EnvironmentThreadShell,
  EnvironmentThreadStructure,
} from "@t3tools/client-runtime/state/models";
import { derivePendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import {
  isMatterBotDirectChat,
  matterBotMainThreadId,
  type EnvironmentId,
  type MatterBot,
  type MatterBotRoomDelivery,
  type OrchestrationV2PendingRuntimeRequestSummary,
  type ProjectId,
  type ScopedThreadRef,
} from "@t3tools/contracts";

export function roomDeliveryThread(
  environmentId: EnvironmentId,
  bot: Pick<MatterBot, "id" | "mainThreadId" | "enabled" | "archivedAt">,
  delivery: MatterBotRoomDelivery,
) {
  return bot.enabled &&
    bot.archivedAt === null &&
    delivery.state === "dispatched" &&
    delivery.runId &&
    delivery.botId === bot.id &&
    bot.mainThreadId === matterBotMainThreadId(bot.id) &&
    delivery.threadId === bot.mainThreadId
    ? scopeThreadRef(environmentId, bot.mainThreadId)
    : null;
}

type Candidate = {
  readonly thread: ScopedThreadRef;
  readonly projectId: ProjectId;
  readonly pending: OrchestrationV2PendingRuntimeRequestSummary;
};

// Main also serves other rooms and direct messages. A waiting run may have no activeRunId.
export function roomDeliveryActivity(
  thread: ScopedThreadRef | null,
  projectId: ProjectId | null,
  delivery: MatterBotRoomDelivery,
  shell: EnvironmentThreadShell | null,
): "typing" | Candidate | null {
  if (
    !thread ||
    !shell ||
    shell.environmentId !== thread.environmentId ||
    shell.id !== thread.threadId ||
    (projectId !== null && shell.projectId !== projectId) ||
    shell.handoff?.state === "departing" ||
    !isMatterBotDirectChat(shell.source, thread.threadId)
  )
    return null;
  const { activeRunId, pendingRuntimeRequest: pending, activityRunStatus, status } = shell.source;
  const active = activeRunId === delivery.runId;
  if (!pending) return active ? "typing" : null;
  const waiting = activeRunId === null && (activityRunStatus ?? status) === "waiting";
  if (
    pending.blocking === false ||
    pending.userOnly ||
    pending.kind === "auth_refresh" ||
    pending.kind === "dynamic_tool_call" ||
    (!active && !waiting)
  )
    return null;
  return { thread, projectId: shell.projectId, pending };
}

// Only the request's own item links it to the run. The room can show its kind, never its contents.
export function roomDeliveryDecision(
  { thread, projectId, pending }: Candidate,
  delivery: MatterBotRoomDelivery,
  detail: EnvironmentThreadStructure,
) {
  const { projection } = detail;
  if (
    detail.environmentId !== thread.environmentId ||
    projection.thread.id !== thread.threadId ||
    projection.thread.projectId !== projectId ||
    projection.thread.archivedAt !== null ||
    projection.thread.deletedAt !== null ||
    delivery.threadId !== thread.threadId ||
    !delivery.runId
  )
    return null;
  const run = projection.runs.findLast((entry) => entry.id === delivery.runId);
  if (
    !run ||
    run.threadId !== thread.threadId ||
    run.completedAt !== null ||
    run.userMessageId !== `matter-room:${delivery.id}` ||
    (run.status !== "running" && run.status !== "waiting" && run.status !== "starting")
  )
    return null;
  const request = projection.runtimeRequests.find((entry) => entry.id === pending.id);
  if (
    !request ||
    request.kind !== pending.kind ||
    request.status !== "pending" ||
    request.resolvedAt !== null ||
    request.responseCapability.type !== "live"
  )
    return null;
  const item = projection.turnItems.findLast(
    (entry) =>
      (entry.type === "approval_request" || entry.type === "user_input_request") &&
      entry.requestId === request.id,
  );
  if (
    item?.status !== "waiting" ||
    item.completedAt !== null ||
    item.threadId !== thread.threadId ||
    item.runId !== run.id ||
    item.nodeId !== request.nodeId
  )
    return null;
  if (item.type === "approval_request" && item.requestKind === request.kind) return "approval";
  if (
    item.type === "user_input_request" &&
    request.kind === "user_input" &&
    item.questions.length > 0 &&
    item.responseMode !== "message" &&
    !item.questionAnswer &&
    // The chat's QuestionCard only offers an answer for the first pending question set.
    derivePendingThreadRequests(projection).userInputs[0]?.requestId === request.id
  )
    return "question";
  return null;
}
