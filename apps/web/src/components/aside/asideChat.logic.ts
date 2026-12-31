import { RuntimeRequestId } from "@t3tools/contracts/baseSchemas";
import {
  ASIDE_THREAD_ID_PREFIX,
  type AsidePendingQuestion,
  type AsideTranscriptResponse,
} from "@t3tools/contracts/matterAside";
import { asideQuestionId, type AsideActivity } from "@t3tools/client-runtime/matter/aside";
import { msg } from "gt-react";

import type { PendingUserInput as ThreadPendingUserInput } from "../../session-logic";
import type { CloudTranscriptRow } from "../cloud/claudeCloudTranscript.logic";

export const ASIDE_ACTIVITY_LABELS: Readonly<Record<AsideActivity, string>> = {
  running: msg("Working"),
  needs_input: msg("Needs you"),
  idle: msg("Idle"),
  failed: msg("Failed"),
};

const toRow = (item: AsideTranscriptResponse["turnItems"][number], position: number) =>
  ({
    position,
    visibility: "local",
    sourceThreadId: item.threadId,
    sourceItemId: item.id,
    item,
  }) satisfies CloudTranscriptRow;

/**
 * Applies one transcript read. `unchanged` keeps the rows; otherwise the response holds every
 * item, and rows whose item reads the same keep their identity so the timeline re-derives only
 * what moved.
 */
export function mergeAsideRows(
  current: ReadonlyArray<CloudTranscriptRow> | null,
  response: Pick<AsideTranscriptResponse, "unchanged" | "turnItems">,
): ReadonlyArray<CloudTranscriptRow> {
  if (response.unchanged && current !== null) return current;
  const previous = new Map((current ?? []).map((row) => [row.item.id, row] as const));
  let same = current !== null && current.length === response.turnItems.length;
  const next = response.turnItems.map((item, position) => {
    const row = previous.get(item.id);
    if (row && row.position === position && JSON.stringify(row.item) === JSON.stringify(item)) {
      if (current?.[position] !== row) same = false;
      return row;
    }
    same = false;
    return toRow(item, position);
  });
  return same && current !== null ? current : next;
}

export const asideThreadKey = (sessionId: string) => `${ASIDE_THREAD_ID_PREFIX}${sessionId}`;

/** Aside's `ask_user_question` in the shape Matter's Questions card draws. */
export function asidePendingUserInput(
  pending: AsidePendingQuestion,
  createdAt: string,
): ThreadPendingUserInput {
  return {
    requestId: RuntimeRequestId.make(pending.toolCallId),
    createdAt,
    responseCapability: "live",
    dismissible: false,
    questions: pending.questions.map((question, index) => ({
      id: asideQuestionId(pending.toolCallId, index),
      header: question.header?.trim() || "Questions",
      question: question.question,
      multiSelect: false,
      options: question.options.map((option) => ({
        label: option.label,
        description: option.description ?? "",
      })),
    })) as unknown as ThreadPendingUserInput["questions"],
  };
}
