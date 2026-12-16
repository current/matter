import {
  transitionThreadHistoryAutoLoad,
  type ThreadHistoryAutoLoadState,
  type ThreadHistoryAutoLoadViewport,
} from "@t3tools/client-runtime/state/threads";

/** The list extends above the page. Its top padding cancels the clip at offset zero. */
export function chatHistoryViewport(
  offset: number,
  contentHeight: number,
  listHeight: number,
  top: number,
  bottom: number,
  timestampMs: number,
): ThreadHistoryAutoLoadViewport {
  "worklet";
  return {
    scrollOffset: offset,
    contentSize: contentHeight - top,
    viewportSize: listHeight - top - Math.max(0, bottom),
    timestampMs,
    suppressed: false,
  };
}

// Keep ordinary scrolling on the UI thread. Sample both directions near the boundary so a
// reversal can cancel continuation. A pull on a page that already fits has no in-bounds delta.
export function chatHistoryScroll(
  previous: number | null,
  offset: number,
  dragging: boolean,
  reach: number,
) {
  "worklet";
  if (previous === null || Math.min(previous, offset) > reach) return null;
  if (dragging && offset < -1 && previous >= -1) return "intent-up";
  if (Math.abs(Math.max(0, offset) - Math.max(0, previous)) >= 32 || (offset <= 0 && previous > 0))
    return "scroll";
  return null;
}

export type ChatHistoryEvent = "begin" | "scroll" | "intent-up" | "sync" | "layout-settled";

/** Each drag starts at the reader's current position, even after a programmatic jump.
 * Keep the in-flight request across drags so a second pull cannot duplicate it. */
export function advanceChatHistory(
  state: ThreadHistoryAutoLoadState,
  type: ChatHistoryEvent,
  viewport: ThreadHistoryAutoLoadViewport,
  leadingItemId: string | null,
  loading: boolean,
) {
  return transitionThreadHistoryAutoLoad(
    type === "begin" ? { ...state, lastScroll: null } : state,
    {
      type: type === "begin" ? "scroll" : type,
      viewport,
      boundary: { hasMoreHistory: true, loading, error: null, leadingItemId, gaps: [] },
    },
  );
}
