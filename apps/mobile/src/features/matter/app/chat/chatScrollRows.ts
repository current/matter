import {
  unreadChatRow,
  type ChatScrollEvent,
  type ChatScrollFrame,
  type ChatScrollReadRow,
} from "@t3tools/client-runtime/matter/chat-scroll";
import { isSteerUserItem, type ChatRow } from "./chatTranscriptRows";

export interface ScrollRows {
  user: string | null;
  rows: readonly ChatScrollReadRow[];
  local: boolean;
  /** The newest message steered the turn already running. */
  steered?: boolean;
  /** The newest message is words said to Voice Mode here, which the chat has no message for yet. */
  said?: boolean;
  queued: readonly string[];
  answer: string | null;
  kind: ChatScrollFrame["kind"];
  revision: string;
}

export const replyKind = (phase: string | null | undefined) =>
  phase === "commentary" ? "work" : phase === "final_answer" ? "answer" : "prose";

export function transcriptScrollRows(
  rows: readonly ChatRow[],
  queued: readonly string[],
  liveWork: boolean,
  saidKey: string | null = null,
): ScrollRows {
  let user: ChatRow | undefined = rows.findLast(
    (row) => row.kind === "pending" || row.kind === "user",
  );
  if (user?.kind === "user" && user.item.inputIntent === "queued_turn" && user.item.runId) {
    const run = user.item.runId;
    user =
      rows.find(
        (row) =>
          row.kind === "user" && row.item.runId === run && row.item.inputIntent === "queued_turn",
      ) ?? user;
  }
  // A side answer sits by its message and ends nothing, so it is never the answer to read.
  const tail = rows.findLast((row) => row.kind !== "assistant" || !row.sideAnswer);
  const reply = !liveWork && tail?.kind === "assistant" ? tail.item : null;
  return {
    user: user?.key ?? null,
    local: user?.kind === "pending",
    steered: user?.kind === "user" && isSteerUserItem(user.item),
    said: saidKey !== null && user?.key === saidKey,
    queued,
    answer: reply ? tail!.key : null,
    rows: rows.map((row) => ({
      id: row.key,
      kind: row === user ? "user" : row.kind === "assistant" ? replyKind(row.item.phase) : "work",
    })),
    kind: reply ? replyKind(reply.phase) : "work",
    revision: (tail?.key ?? "") + ":" + (reply?.text.length ?? 0),
  };
}

// The outbox is shared by every pane. Remember the sender before publishing its optimistic row.
const senders = new Map<string, string>();
export function rememberSendingPane(messageId: string, paneKey: string) {
  senders.set(messageId, paneKey);
  if (senders.size > 256) senders.delete(senders.keys().next().value!);
}

/** Whether this app sent the message since it launched. */
export const sentHere = (messageId: string) => senders.has(messageId);

/** The row a restored chat opens at, "end" when all it showed is gone, null for nothing to read. */
export function unreadRow(before: ScrollRows, next: ScrollRows): string | null {
  if (next.revision === before.revision) return null;
  const row = unreadChatRow(
    next.rows,
    new Set(before.rows.map(({ id }) => id)),
    ({ id }) => id === before.answer && id === next.answer,
  );
  return row === null || row === "end" ? row : row.id;
}

/**
 * Whether a message came after everything shown before, rather than with older rows joining above.
 * A lone row of steps takes a new key as older steps join it, so with none known it came with those.
 */
function arrivedLast(before: ScrollRows, next: ScrollRows, id: string) {
  if (before.rows.length === 0) return true;
  const known = new Set(before.rows.map((row) => row.id));
  const last = next.rows.findLastIndex((row) => known.has(row.id));
  return last >= 0 && next.rows.findIndex((row) => row.id === id) > last;
}

export function scrollArrival(
  before: ScrollRows | null,
  next: ScrollRows,
  restored: boolean,
  paneKey?: string,
): ChatScrollEvent {
  const sender = next.user ? senders.get(next.user.replace(/^msg:/, "")) : undefined;
  const elsewhere = sender !== undefined && sender !== paneKey;
  if (!before) return next.local && !elsewhere ? "open" : "layout";
  if (restored) {
    if (next.revision === before.revision) return "restore";
    const row = unreadRow(before, next);
    return row === "end" ? "latest" : row ? "unread" : "layout";
  }
  if (before.user !== next.user) {
    if (before.user !== null && next.queued.includes(before.user)) return "withdrawn";
    if (before.local && !next.local) return "failed";
    if (elsewhere) return "layout";
    if (next.user && before.queued.includes(next.user)) return "dequeue";
    if (next.local || sender !== undefined) return "send";
    if (next.user && arrivedLast(before, next, next.user)) return "remote";
  }
  if (next.queued.some((key) => !before.queued.includes(key))) return "queue";
  return "layout";
}

/**
 * What rows mean to a chat, by where it stood. Until its first sync lands it is still opening, and
 * whatever rows that brings are read against those it `opened` with, never as arrivals: it comes to
 * where it would have opened on all of them. A message the reader sends ends that.
 */
export function openingArrival(
  chat: {
    readonly opening: boolean;
    /** The rows it showed when it was left; null for a first open. */
    readonly opened: ScrollRows | null;
    readonly last: ScrollRows | null;
    /** It was left away from its end, so it opens on that place. */
    readonly holds: boolean;
  },
  next: ScrollRows,
  paneKey?: string,
) {
  const { opened, last } = chat;
  const opens = chat.opening && !(next.local && last !== opened);
  const from = opens ? opened : last;
  const restored = opens && opened !== null;
  const event = restored && chat.holds ? "restore" : scrollArrival(from, next, restored, paneKey);
  return {
    event,
    target: event === "unread" && from ? unreadRow(from, next) : null,
    /** It starts over, as if these were the first rows it had. */
    again: opens && opened === null && last !== null,
    opening: opens && !next.local,
  };
}
