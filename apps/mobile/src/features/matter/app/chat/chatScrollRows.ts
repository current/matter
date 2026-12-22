import type { ChatScrollEvent, ChatScrollFrame } from "@t3tools/client-runtime/matter/chat-scroll";
import type { ChatRow } from "./chatTranscriptRows";

export interface ScrollRows {
  user: string | null;
  local: boolean;
  queued: readonly string[];
  answer: string | null;
  kind: ChatScrollFrame["kind"];
  revision: string;
}

export function transcriptScrollRows(
  rows: readonly ChatRow[],
  queued: readonly string[],
  liveWork: boolean,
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
  const tail = rows.at(-1);
  const reply = !liveWork && tail?.kind === "assistant" ? tail.item : null;
  return {
    user: user?.key ?? null,
    local: user?.kind === "pending",
    queued,
    answer: reply ? tail!.key : null,
    kind:
      !reply || reply.phase === "commentary"
        ? "work"
        : reply.phase === "final_answer"
          ? "answer"
          : "prose",
    revision: (tail?.key ?? "") + ":" + (reply?.text.length ?? 0),
  };
}

// The outbox is shared by every pane. Remember the sender before publishing its optimistic row.
const senders = new Map<string, string>();
export function rememberSendingPane(messageId: string, paneKey: string) {
  senders.set(messageId, paneKey);
  if (senders.size > 256) senders.delete(senders.keys().next().value!);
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
  if (restored) return next.revision !== before.revision ? "unread" : "restore";
  if (before.user !== next.user) {
    if (before.local && !next.local) return "failed";
    if (elsewhere) return "layout";
    if (next.user && before.queued.includes(next.user)) return "dequeue";
    if (next.local || sender !== undefined) return "send";
    if (next.user) return "remote";
  }
  if (next.queued.some((key) => !before.queued.includes(key))) return "queue";
  return "layout";
}
