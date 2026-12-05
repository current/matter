import { observeResize } from "~/lib/observeResize";

// Marks the rows of the message whose own ink (text line boxes, media, bubble, actions) is near the
// pointer `data-matter-near`, which chat-messages.css reveals actions on instead of the full-width
// row's :hover. The extent is measured on arrival and kept until the rows resize or mutate.

/** 32px reaches a short line's end or a bubble's edge without covering an empty row. */
const NEAR_X = 32;
/** 12px bridges paragraph and heading gaps and the 4px drop to the meta row. */
const NEAR_Y = 12;
/** Once shown, the edge moves out this much so a pointer resting on it doesn't flicker. */
const HYSTERESIS = 8;

const ROW = "[data-timeline-row-id][data-message-id]";
const ACTIONS =
  "[data-matter-message-actions], [data-matter-actions-overlay], [data-matter-assistant-meta]";
const ASSISTANT_SOLID =
  ".chat-markdown-codeblock, .chat-markdown-table-container, pre, table, img, video, svg, [data-matter-diagram]";
const USER_PARTS =
  "[data-user-message-bubble], [data-matter-reply-header], [data-user-message-intent], [data-matter-status], [data-matter-guest-name]";
const ACTION_ITEMS = "[data-matter-message-time], button, a";

/** Rects are stored against the first row's top, so scrolling only shifts them. */
type Extent = { rects: DOMRect[]; rows: HTMLElement[]; top: number; at: number };

/** While a reply streams, its extent is re-measured at most this often. */
const REMEASURE_MS = 100;

function messageRows(root: HTMLElement, messageId: string) {
  return [
    ...root.querySelectorAll<HTMLElement>(`${ROW}[data-message-id="${CSS.escape(messageId)}"]`),
  ];
}

function isMessageRow(row: HTMLElement) {
  return row.classList.contains("group/assistant") || row.querySelector("[data-matter-user-row]");
}

function pushRect(rects: DOMRect[], rect: DOMRect) {
  if (rect.width > 0 && rect.height > 0) rects.push(rect);
}

function measureActions(rects: DOMRect[], actions: Element) {
  for (const item of actions.querySelectorAll(ACTION_ITEMS))
    pushRect(rects, item.getBoundingClientRect());
}

function measureRow(rects: DOMRect[], row: HTMLElement) {
  if (row.querySelector("[data-matter-user-row]")) {
    for (const part of row.querySelectorAll(USER_PARTS))
      pushRect(rects, part.getBoundingClientRect());
    for (const actions of row.querySelectorAll(ACTIONS)) measureActions(rects, actions);
    return;
  }
  // Assistant text: the line boxes of its text nodes, never the full-width blocks around them.
  const range = document.createRange();
  const walker = document.createTreeWalker(row, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        return node.nodeValue?.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      }
      const element = node as Element;
      if (element.matches(ACTIONS)) {
        measureActions(rects, element);
        return NodeFilter.FILTER_REJECT;
      }
      if (element.matches(ASSISTANT_SOLID)) {
        pushRect(rects, element.getBoundingClientRect());
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_SKIP;
    },
  });
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    range.selectNodeContents(node);
    for (const rect of range.getClientRects()) pushRect(rects, rect);
  }
}

function isNear(rects: readonly DOMRect[], x: number, y: number, slack: number) {
  const dx = NEAR_X + slack;
  const dy = NEAR_Y + slack;
  return rects.some(
    (r) => x >= r.left - dx && x <= r.right + dx && y >= r.top - dy && y <= r.bottom + dy,
  );
}

export function observeMatterMessageProximity(root: HTMLElement): () => void {
  if (import.meta.env.MODE === "test") return () => {};

  let messageId: string | null = null;
  let extent: Extent | null = null;
  let stale = false;
  let near: HTMLElement[] = [];
  let x = 0;
  let y = 0;
  let frame = 0;
  let stopResize = () => {};
  const mutation = new MutationObserver(() => (stale = true));

  const watch = (rows: HTMLElement[]) => {
    stopResize();
    stopResize = observeResize(rows, () => (stale = true));
    mutation.disconnect();
    for (const row of rows) {
      mutation.observe(row, { childList: true, subtree: true, characterData: true });
    }
  };

  const setNear = (rows: HTMLElement[]) => {
    for (const row of near) if (!rows.includes(row)) delete row.dataset.matterNear;
    for (const row of rows) row.dataset.matterNear = "";
    near = rows;
  };

  const update = () => {
    frame = 0;
    const target = document.elementFromPoint(x, y);
    const row = target && root.contains(target) ? target.closest<HTMLElement>(ROW) : null;
    const id = row && isMessageRow(row) ? (row.dataset.messageId ?? null) : null;
    if (!row || !id) {
      setNear([]);
      return;
    }
    const now = performance.now();
    if (
      id !== messageId ||
      !extent ||
      !extent.rows.every((r) => r.isConnected) ||
      (stale && now - extent.at >= REMEASURE_MS)
    ) {
      if (id !== messageId) setNear([]);
      messageId = id;
      stale = false;
      const rows = messageRows(root, id);
      const rects: DOMRect[] = [];
      for (const r of rows) measureRow(rects, r);
      extent = { rects, rows, top: rows[0]?.getBoundingClientRect().top ?? 0, at: now };
      watch(rows);
    }
    const shift = (extent.rows[0]?.getBoundingClientRect().top ?? 0) - extent.top;
    const onActions = target?.closest(ACTION_ITEMS)?.closest(ACTIONS) != null;
    const slack = near.length > 0 ? HYSTERESIS : 0;
    setNear(onActions || isNear(extent.rects, x, y - shift, slack) ? extent.rows : []);
  };

  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(update);
  };
  const onMove = (event: PointerEvent) => {
    if (event.pointerType === "touch") return;
    x = event.clientX;
    y = event.clientY;
    schedule();
  };
  const onLeave = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    setNear([]);
  };
  const onScroll = () => {
    if (near.length > 0 || root.matches(":hover")) schedule();
  };
  const onResize = () => (stale = true);

  root.addEventListener("pointermove", onMove, { passive: true });
  root.addEventListener("pointerleave", onLeave);
  root.addEventListener("scroll", onScroll, { capture: true, passive: true });
  window.addEventListener("resize", onResize);
  return () => {
    onLeave();
    stopResize();
    mutation.disconnect();
    root.removeEventListener("pointermove", onMove);
    root.removeEventListener("pointerleave", onLeave);
    root.removeEventListener("scroll", onScroll, { capture: true });
    window.removeEventListener("resize", onResize);
  };
}
