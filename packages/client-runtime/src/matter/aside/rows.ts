import type {
  AsideSession,
  AsideTranscriptResponse,
  OrchestrationV2ProjectedTurnItem,
} from "@t3tools/contracts";

/** An Aside chat's turn items as the rows Matter's transcripts draw. */
export type AsideTranscriptRow = OrchestrationV2ProjectedTurnItem;

const toRow = (
  item: AsideTranscriptResponse["turnItems"][number],
  position: number,
): AsideTranscriptRow => ({
  position,
  visibility: "local",
  sourceThreadId: item.threadId,
  sourceItemId: item.id,
  item,
});

/**
 * Applies one transcript read. `unchanged` keeps the rows; otherwise the response holds every
 * item, and rows whose item reads the same keep their identity so a transcript re-derives only
 * what moved. The same array comes back when nothing moved.
 */
export function mergeAsideRows(
  current: ReadonlyArray<AsideTranscriptRow> | null,
  response: Pick<AsideTranscriptResponse, "unchanged" | "turnItems">,
): ReadonlyArray<AsideTranscriptRow> {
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

/**
 * A chat reads as unread while it waits on the user, or when it changed after it was last read.
 * A chat with no read time was never tracked, so it reads as read.
 */
export function isAsideSessionUnread(
  session: Pick<AsideSession, "updatedAt" | "readAt">,
  activity: AsideSession["activity"],
): boolean {
  return (
    activity === "needs_input" || (session.readAt !== null && session.updatedAt > session.readAt)
  );
}
