import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  matterBotMainThreadId,
  type MatterBotAssignment,
  type MatterBotAssignments,
} from "@t3tools/contracts/matterNativeBots";

export interface AssignmentChat {
  threadRef: ScopedThreadRef;
  botId: string;
  sessionId: string;
}

export function assignmentsForChat(
  { threadRef, botId, sessionId }: AssignmentChat,
  result: (MatterBotAssignments & { sessionId: string }) | null,
) {
  if (
    !sessionId ||
    result?.sessionId !== sessionId ||
    result.environmentId !== threadRef.environmentId ||
    result.botId !== botId ||
    result.threadId !== threadRef.threadId
  )
    return [];

  return result.assignments
    .filter(
      (row) =>
        row.sourceThreadId === threadRef.threadId &&
        row.botId !== botId &&
        row.threadId === matterBotMainThreadId(row.botId),
    )
    .map((row) => ({
      ...row,
      answer: row.status === "completed" ? row.answer?.trim() || null : null,
      target:
        row.status === "unavailable"
          ? null
          : {
              environmentId: threadRef.environmentId,
              threadId: row.threadId,
              messageId: row.messageId,
            },
    }));
}

export function assignmentPending({ status }: MatterBotAssignment) {
  return status === "queued" || status === "running" || status === "waiting";
}
