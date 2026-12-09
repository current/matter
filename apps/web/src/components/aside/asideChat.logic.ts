import {
  ASIDE_THREAD_ID_PREFIX,
  RuntimeRequestId,
  type AsidePendingQuestion,
  type AsideSession,
  type AsideTranscriptResponse,
} from "@t3tools/contracts";
import {
  resolvePendingUserInputAnswer,
  type PendingUserInputDraftAnswer,
} from "@t3tools/client-runtime/state/pending-user-input";
import { msg } from "gt-react";

import type { PendingUserInput as ThreadPendingUserInput } from "../../session-logic";
import type { CloudTranscriptRow } from "../cloud/claudeCloudTranscript.logic";

export type AsideActivity = AsideSession["activity"];
export type AsideSendMode = "resume" | "queue" | "steer";

export const ASIDE_ACTIVE_POLL_MS = 1_000;
export const ASIDE_IDLE_POLL_MS = 5_000;

export const ASIDE_ACTIVITY_LABELS: Readonly<Record<AsideActivity, string>> = {
  running: msg("Working"),
  needs_input: msg("Needs you"),
  idle: msg("Idle"),
  failed: msg("Failed"),
};

export function isAsideActive(activity: AsideActivity | null | undefined): boolean {
  return activity === "running" || activity === "needs_input";
}

/** About a second while a turn runs or waits on the user (or just after a send), else five. */
export function asideTranscriptPollDelay(
  activity: AsideActivity | null | undefined,
  boosted: boolean,
): number {
  return boosted || isAsideActive(activity) ? ASIDE_ACTIVE_POLL_MS : ASIDE_IDLE_POLL_MS;
}

/**
 * How a message goes out: an idle chat starts a turn; a running one queues it after the current
 * step unless the user chose to interrupt; a waiting question is answered by steering.
 */
export function asideSendMode(
  activity: AsideActivity | null | undefined,
  interrupt: boolean,
): AsideSendMode {
  if (activity === "needs_input") return "steer";
  if (activity === "running") return interrupt ? "steer" : "queue";
  return "resume";
}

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

/** Needs you first, then working, then newest activity. */
export function rankAsideSessions(
  sessions: ReadonlyArray<AsideSession>,
): ReadonlyArray<AsideSession> {
  const rank = (session: AsideSession) =>
    session.activity === "needs_input" ? 0 : session.activity === "running" ? 1 : 2;
  return sessions.toSorted(
    (left, right) => rank(left) - rank(right) || right.updatedAt.localeCompare(left.updatedAt),
  );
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
      id: `${pending.toolCallId}:${index}`,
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

/**
 * The answer Aside reads as the next message: the chosen label (or typed text) for one question,
 * one "question: answer" line each for several. Null while a question is unanswered.
 */
export function asideAnswerPrompt(
  pending: ThreadPendingUserInput,
  answers: Record<string, PendingUserInputDraftAnswer>,
): string | null {
  const lines: Array<string> = [];
  for (const question of pending.questions) {
    const answer = resolvePendingUserInputAnswer(question, answers[question.id]);
    const text = typeof answer === "string" ? answer.trim() : (answer ?? []).join(", ");
    if (text === "") return null;
    lines.push(pending.questions.length === 1 ? text : `${question.question}: ${text}`);
  }
  return lines.length === 0 ? null : lines.join("\n");
}
