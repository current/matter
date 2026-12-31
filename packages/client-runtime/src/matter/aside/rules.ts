import type {
  AsideChild,
  AsidePendingQuestion,
  AsideSession,
  AsideTranscriptResponse,
} from "@t3tools/contracts/matterAside";

import {
  resolvePendingUserInputAnswer,
  type PendingUserInputDraftAnswer,
} from "../../state/pendingUserInput.ts";

/** Aside chats as every Matter client shows them: send modes, polling, status and grouping. */

export type AsideActivity = AsideSession["activity"];
export type AsideSendMode = "resume" | "queue" | "steer";

export const ASIDE_ACTIVE_POLL_MS = 1_000;
export const ASIDE_IDLE_POLL_MS = 5_000;
const ASIDE_LIST_ACTIVE_POLL_MS = 5_000;
const ASIDE_LIST_IDLE_POLL_MS = 30_000;

function isAsideActive(activity: AsideActivity | null | undefined): boolean {
  return activity === "running" || activity === "needs_input";
}

/** About a second while a turn runs or waits on the user (or just after a send), else five. */
export function asideTranscriptPollDelay(
  activity: AsideActivity | null | undefined,
  boosted: boolean,
): number {
  return boosted || isAsideActive(activity) ? ASIDE_ACTIVE_POLL_MS : ASIDE_IDLE_POLL_MS;
}

export function asideListPollDelay(sessions: ReadonlyArray<AsideSession> | null): number {
  return sessions?.some((session) => isAsideActive(session.activity))
    ? ASIDE_LIST_ACTIVE_POLL_MS
    : ASIDE_LIST_IDLE_POLL_MS;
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

/**
 * Bold until opened, in Aside (`readAt`) or in Matter (`seenAt`, the newest update this device
 * showed: Matter can't mark a chat read in Aside). A question waiting on the user always is.
 */
export function isAsideUnread(
  session: Pick<AsideSession, "activity" | "updatedAt" | "readAt">,
  seenAt: string | null,
): boolean {
  if (session.activity === "needs_input") return true;
  const readAt =
    session.readAt === null || (seenAt !== null && seenAt > session.readAt)
      ? seenAt
      : session.readAt;
  return readAt === null || session.updatedAt > readAt;
}

/**
 * Aside chats a device showed, by session id, with the newest update it showed: `isAsideUnread`'s
 * `seenAt`. Each client keeps it per device under this key.
 */
export type AsideSeen = Readonly<Record<string, string>>;
export const ASIDE_SEEN_STORAGE_KEY = "mattr:aside:seen:v1";
const ASIDE_SEEN_LIMIT = 300;

export function parseAsideSeen(value: unknown): AsideSeen {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
}

/** The record with this showing added; the same record when it adds nothing. */
export function withAsideSeen(seen: AsideSeen, sessionId: string, updatedAt: string): AsideSeen {
  const known = seen[sessionId];
  if (known !== undefined && known >= updatedAt) return seen;
  // Newest first, so the oldest fall off past the limit.
  return Object.fromEntries(
    Object.entries({ ...seen, [sessionId]: updatedAt })
      .sort((left, right) => right[1].localeCompare(left[1]))
      .slice(0, ASIDE_SEEN_LIMIT),
  );
}

/** The status every client words and tints: working green, input amber, failed red. */
export type AsideStatusKind = "working" | "input" | "idle" | "failed";

export const ASIDE_STATUS_KIND: Readonly<Record<AsideActivity, AsideStatusKind>> = {
  running: "working",
  needs_input: "input",
  idle: "idle",
  failed: "failed",
};

/** Needs you first, then working, then newest activity. */
function rankAsideSessions<S extends Pick<AsideSession, "activity" | "updatedAt">>(
  sessions: ReadonlyArray<S>,
): ReadonlyArray<S> {
  const rank = (session: S) =>
    session.activity === "needs_input" ? 0 : session.activity === "running" ? 1 : 2;
  return [...sessions].sort(
    (left, right) => rank(left) - rank(right) || right.updatedAt.localeCompare(left.updatedAt),
  );
}

// ── Questions ──────────────────────────────────────────────────────────────────────────────

export const asideQuestionId = (toolCallId: string, index: number) => `${toolCallId}:${index}`;

/**
 * The answer Aside reads as the next message: the chosen label (or typed text) for one question,
 * one "question: answer" line each for several. Null while a question is unanswered.
 */
export function asideAnswerPrompt(
  pending: AsidePendingQuestion,
  answers: Readonly<Record<string, PendingUserInputDraftAnswer>>,
): string | null {
  const lines: Array<string> = [];
  for (const [index, question] of pending.questions.entries()) {
    const id = asideQuestionId(pending.toolCallId, index);
    const answer = resolvePendingUserInputAnswer(
      { id, options: question.options, multiSelect: false },
      answers[id],
    );
    const text = typeof answer === "string" ? answer.trim() : (answer ?? []).join(", ");
    if (text === "") return null;
    lines.push(pending.questions.length === 1 ? text : `${question.question}: ${text}`);
  }
  return lines.length === 0 ? null : lines.join("\n");
}

// ── Subagents ──────────────────────────────────────────────────────────────────────────────

export interface AsideSessionGroup {
  readonly session: AsideSession;
  /** The chat's state counting its subagents: a running child keeps it working. */
  readonly activity: AsideActivity;
  /** Subagents still running or waiting, oldest first. Finished ones never nest. */
  readonly liveChildren: ReadonlyArray<AsideChild>;
}

function childOfSession(session: AsideSession): AsideChild {
  return {
    id: session.id,
    title: session.title,
    status: session.status,
    activity: session.activity,
    model: session.model,
    startedAt: session.createdAt,
    finishedAt: null,
  };
}

/**
 * Top-level chats in rank order, each with its live subagents: children listed as sessions with a
 * parent, plus those an open transcript reported. A child whose parent is not listed is left out.
 */
export function groupAsideSessions(
  sessions: ReadonlyArray<AsideSession>,
  reportedChildren: ReadonlyMap<string, ReadonlyArray<AsideChild>> = new Map(),
): ReadonlyArray<AsideSessionGroup> {
  const children = new Map<string, Map<string, AsideChild>>();
  const add = (parentId: string, child: AsideChild) => {
    const known = children.get(parentId) ?? new Map<string, AsideChild>();
    known.set(child.id, child);
    children.set(parentId, known);
  };
  for (const [parentId, reported] of reportedChildren) {
    for (const child of reported) add(parentId, child);
  }
  // The list is read more often than a closed chat's transcript, so its word wins.
  const roots: Array<AsideSession> = [];
  for (const session of sessions) {
    if (session.parentId === null) roots.push(session);
    else add(session.parentId, childOfSession(session));
  }
  const groups = roots.map((session): AsideSessionGroup & { readonly updatedAt: string } => {
    const liveChildren = [...(children.get(session.id)?.values() ?? [])]
      .filter((child) => isAsideActive(child.activity))
      .sort((left, right) => left.startedAt.localeCompare(right.startedAt));
    const activity =
      session.activity === "needs_input" ||
      liveChildren.some((child) => child.activity === "needs_input")
        ? "needs_input"
        : session.activity === "running" || liveChildren.length > 0
          ? "running"
          : session.activity;
    return { session, activity, liveChildren, updatedAt: session.updatedAt };
  });
  return rankAsideSessions(groups).map(({ session, activity, liveChildren }) => ({
    session,
    activity,
    liveChildren,
  }));
}

/** The host omits live details on an unchanged revision. Clear them only when the turn ends. */
export function asideLiveDetails(
  previous: Pick<AsideTranscriptResponse, "pendingQuestion" | "workStartedAt">,
  response: Pick<
    AsideTranscriptResponse,
    "unchanged" | "session" | "pendingQuestion" | "workStartedAt"
  >,
) {
  const activity = response.session.activity;
  return {
    pendingQuestion:
      activity === "needs_input"
        ? (response.pendingQuestion ?? (response.unchanged ? previous.pendingQuestion : null))
        : null,
    workStartedAt: isAsideActive(activity)
      ? (response.workStartedAt ?? (response.unchanged ? previous.workStartedAt : null))
      : null,
  };
}

/** A launch adds its saved row. Later reads only update listed chats, never re-list an archive. */
export function updateAsideList(
  sessions: ReadonlyArray<AsideSession> | null,
  session: AsideSession,
  launched = false,
) {
  if (session.parentId !== null) return sessions;
  const index = sessions?.findIndex((item) => item.id === session.id) ?? -1;
  if (index < 0 || sessions === null) return launched ? [session, ...(sessions ?? [])] : sessions;
  const current = sessions[index]!;
  if (
    Date.parse(current.updatedAt) > Date.parse(session.updatedAt) ||
    JSON.stringify(current) === JSON.stringify(session)
  )
    return sessions;
  return sessions.with(index, session);
}

export const ASIDE_PUBLICATION_GRACE_MS = 12_000;

/** A list read owns membership, except for local archives and launches still being published. */
export function mergeAsideList(
  before: ReadonlyArray<AsideSession> | null,
  current: ReadonlyArray<AsideSession> | null,
  incoming: ReadonlyArray<AsideSession>,
  publishing: (id: string) => boolean,
): ReadonlyArray<AsideSession> {
  if (!current) return incoming;
  const previous = new Map(before?.map((row) => [row.id, row]));
  const local = new Map(current.map((row) => [row.id, row]));
  const merged: AsideSession[] = [];
  for (const row of incoming) {
    const active = local.get(row.id);
    if (!active && previous.has(row.id)) continue;
    local.delete(row.id);
    const newer =
      active &&
      (Date.parse(active.updatedAt) > Date.parse(row.updatedAt) ||
        (active !== previous.get(row.id) &&
          Date.parse(active.updatedAt) === Date.parse(row.updatedAt)));
    merged.push(newer ? active : row);
  }
  return [
    ...Array.from(local.values()).filter((row) => !row.parentId && publishing(row.id)),
    ...merged,
  ];
}
