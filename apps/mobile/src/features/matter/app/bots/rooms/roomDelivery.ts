import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  roomDeliveryThreadId,
  roomDeliveryThreadMatches,
} from "@t3tools/client-runtime/matter/room-discussions";
import type {
  EnvironmentThreadShell,
  EnvironmentThreadStructure,
} from "@t3tools/client-runtime/state/models";
import { derivePendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { MatterBotRoomDelivery } from "@t3tools/contracts/matterBotRooms";
import { matterBotMainThreadId, type MatterBot } from "@t3tools/contracts/matterNativeBots";
import type { OrchestrationV2PendingRuntimeRequestSummary } from "@t3tools/contracts/orchestrationV2";

export function roomDeliveryThread(
  environmentId: EnvironmentId,
  roomId: string,
  bot: Pick<MatterBot, "id" | "mainThreadId" | "enabled" | "archivedAt">,
  delivery: MatterBotRoomDelivery,
) {
  if (bot.archivedAt !== null) return null;
  const missed = delivery.state === "interrupted" || delivery.state === "failed";
  if (!missed && (!bot.enabled || delivery.state !== "dispatched" || !delivery.runId)) return null;
  const threadId = roomDeliveryThreadId(roomId, bot, delivery);
  return threadId ? scopeThreadRef(environmentId, threadId) : null;
}

export function roomDeliveryStillCurrent(
  deliveries: readonly MatterBotRoomDelivery[],
  shown: MatterBotRoomDelivery,
) {
  return deliveries.some(
    (item) =>
      item.id === shown.id &&
      item.botId === shown.botId &&
      item.messageId === shown.messageId &&
      item.threadId === shown.threadId &&
      item.runId === shown.runId &&
      item.state === shown.state,
  );
}

// Scratch bots have no configured project. Their discussion still has to share Main's actual one.
export function liveRoomThread(
  thread: ScopedThreadRef | null,
  roomId: string,
  botId: string,
  projectId: ProjectId | null,
  shell: EnvironmentThreadShell | null,
  main: EnvironmentThreadShell | null,
) {
  if (
    !thread ||
    !shell ||
    shell.environmentId !== thread.environmentId ||
    shell.id !== thread.threadId ||
    shell.source.id !== thread.threadId ||
    shell.source.projectId !== shell.projectId ||
    (projectId !== null && shell.projectId !== projectId) ||
    !roomDeliveryThreadMatches(shell.source, roomId, botId)
  )
    return null;
  const mainId = matterBotMainThreadId(botId);
  const target = { thread, roomId, botId, source: shell.source };
  if (thread.threadId === mainId) return target;
  return main?.environmentId === thread.environmentId &&
    main.id === mainId &&
    main.source.id === mainId &&
    main.projectId === shell.projectId &&
    main.source.projectId === shell.projectId &&
    roomDeliveryThreadMatches(main.source, roomId, botId)
    ? target
    : null;
}

type Candidate = NonNullable<ReturnType<typeof liveRoomThread>> & {
  readonly pending: OrchestrationV2PendingRuntimeRequestSummary;
};

// Main also serves other rooms and direct messages. A waiting run may have no activeRunId.
export function roomDeliveryActivity(
  target: ReturnType<typeof liveRoomThread>,
  delivery: MatterBotRoomDelivery,
): "typing" | Candidate | null {
  if (
    !target ||
    delivery.state !== "dispatched" ||
    !delivery.runId ||
    delivery.botId !== target.botId ||
    delivery.threadId !== target.thread.threadId
  )
    return null;
  const { activeRunId, pendingRuntimeRequest: pending, activityRunStatus, status } = target.source;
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
  return { ...target, pending };
}

// Only the request's own item links it to the run. The room can show its kind, never its contents.
export function roomDeliveryDecision(
  { thread, roomId, botId, source, pending }: Candidate,
  delivery: MatterBotRoomDelivery,
  detail: EnvironmentThreadStructure,
) {
  const { projection } = detail;
  if (
    detail.environmentId !== thread.environmentId ||
    projection.thread.id !== thread.threadId ||
    projection.thread.projectId !== source.projectId ||
    !roomDeliveryThreadMatches(
      {
        ...projection.thread,
        updatedAt: source.updatedAt,
        lastVisitedAt: source.lastVisitedAt ?? null,
      },
      roomId,
      botId,
    ) ||
    delivery.botId !== botId ||
    delivery.state !== "dispatched" ||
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
