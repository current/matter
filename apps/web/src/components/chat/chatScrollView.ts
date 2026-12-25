import {
  chatScroll,
  chatScrollTuning,
  initialChatScroll,
  unreadChatRow,
  type ChatScrollEvent,
  type ChatScrollFrame,
  type ChatScrollState,
} from "@t3tools/client-runtime/matter/chat-scroll";

import { insideFrame, rowMotionOffset } from "./chatRowMotion";
import { listenForChatScrollInput } from "./chatScrollInput";
import { animatePageScroll, getPageScrollEnv } from "./pageScrollController";

export interface ChatScrollRow {
  readonly id: string;
  readonly kind: "user" | "work" | "prose" | "answer" | "status";
  /** Set on user messages; survives the optimistic row becoming the server's. */
  readonly messageId?: string | undefined;
  readonly guest?: { readonly name: string; readonly text: string } | undefined;
  /** Your words while you say them; another message takes their place once they are sent. */
  readonly speaking?: boolean | undefined;
  /** How much an answer says, so one that grew while the chat was closed counts as new. */
  readonly length?: number | undefined;
  /** Keeps its id as it moves to the newest work, so it can't tell what is new. */
  readonly moves?: boolean | undefined;
}

export interface ChatScrollModel {
  /** The thread; its reading position is remembered under this key. */
  readonly key: string;
  readonly rows: ReadonlyArray<ChatScrollRow>;
  readonly working: boolean;
  readonly needsInput: boolean;
  readonly enabled: boolean;
  /** Rows may still be arriving from the server; new ones are history, not news. */
  readonly syncing: boolean;
  readonly openAtLastMessage?: boolean | undefined;
  /** Something full screen covers the chat; leave it where it is. */
  readonly held?: boolean | undefined;
}

export interface ChatScrollElements {
  readonly scroller: HTMLElement;
  /** Everything under the last row that covers or pads it; measured, never scrolled past. */
  readonly inset: HTMLElement;
  /** Owned here: blank room under a sent message. */
  readonly room: HTMLElement;
  /** Chrome drawn over the top of the scroller. */
  readonly topInset?: (() => number) | undefined;
  /** Where a virtualized list puts a row that isn't mounted, from the scroller's content top. */
  readonly estimate?: ((rowId: string) => { top: number; height: number } | null) | undefined;
  /** The reader asked for what is above, even with nothing left to scroll. */
  readonly onReadUp?: (() => void) | undefined;
}

export interface ChatScrollPill {
  readonly label: ChatScrollState["pill"];
  /** Counts the changes that come with a chat opening, which show at once rather than animate. */
  readonly opens: number;
}

export interface ChatSettle {
  /** How far this step scrolled the chat. */
  readonly scrolledBy: number;
  /** `layout` keeps the reader's place as content changes; `move` takes them to a message. */
  readonly cause: "open" | "layout" | "move" | "reader";
}

interface RowBox {
  readonly top: number;
  readonly height: number;
  readonly exact: boolean;
}

interface Anchor {
  readonly rowId: string;
  readonly element: Element | null;
  readonly range: Range | null;
  /** Where the range began; a range lets go of text that leaves the page. */
  readonly text?: { readonly node: Text; readonly at: number } | undefined;
  readonly top: number;
}

/** A line of text by its place in its row's words, which outlives the row's elements. */
interface Line {
  readonly rowId: string;
  readonly at: number;
  readonly text: string;
  /** From the line to the top of the view. */
  readonly offset: number;
}

interface Remembered {
  readonly state: ChatScrollState;
  readonly anchor: { readonly rowId: string; readonly offset: number } | null;
  readonly line: Line | null;
  /** Each row's length, leaving out those that move. */
  readonly rows: ReadonlyMap<string, number>;
}

const ROW = "data-timeline-row-id";
const MAX_REMEMBERED = 100;
const LINE_SNIPPET = 32;
const HEADER_HOLD_MS = 1000;
const PLACE_MS = 1000;
/** A sent row that never measures still lifts, from its estimated place. */
const MEASURE_WAIT_MS = 150;
/** Long enough that a pill a chunk of text raised and the next scroll settled is never seen. */
const PILL_DELAY_MS = 120;
/** A reader back across the threshold this soon turns the leaving pill around. */
const PILL_RETURN_MS = 200;

/** By pane and thread, so two panes on one thread keep their own places. */
const remembered = new Map<string, Remembered>();

export function forgetChatScrolls() {
  remembered.clear();
}

const topIn = (element: Element) => element.getBoundingClientRect().top - rowMotionOffset(element);
const inRow = (range: Range) => range.startContainer.parentElement;

function* wordsOf(row: Element) {
  const walker = row.ownerDocument.createTreeWalker(row, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) yield walker.currentNode as Text;
}

function readLine({ rowId, text, top }: Anchor, viewTop: number): Line | null {
  const row = text?.node.parentElement?.closest(`[${ROW}]`);
  if (!text || row?.getAttribute(ROW) !== rowId) return null;
  let at = text.at;
  for (const node of wordsOf(row)) {
    if (node === text.node) break;
    at += node.data.length;
  }
  const snippet = (row.textContent ?? "").slice(at, at + LINE_SNIPPET);
  return { rowId, at, text: snippet, offset: viewTop - top };
}

/** The line's range in the row as it is drawn now, or null when its words are gone. */
function findLine(row: Element, line: Line): Range | null {
  const content = row.textContent ?? "";
  let at = content.startsWith(line.text, line.at) ? line.at : content.indexOf(line.text);
  if (at === -1) return null;
  for (const node of wordsOf(row)) {
    if (at < node.data.length) {
      const range = row.ownerDocument.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + 1);
      return range;
    }
    at -= node.data.length;
  }
  return null;
}

/**
 * Keeps every place the reader could be scrolled to in range until we have measured again. When
 * content shrinks the browser would otherwise move them itself, and that looks like scrolling.
 */
function addScrollFloor(scroller: HTMLElement) {
  const floor = scroller.ownerDocument.createElement("div");
  floor.setAttribute("aria-hidden", "true");
  Object.assign(floor.style, {
    position: "absolute",
    top: "0",
    left: "0",
    width: "1px",
    height: "100%",
    visibility: "hidden",
    pointerEvents: "none",
  });
  if (getComputedStyle(scroller).position === "static") scroller.style.position = "relative";
  scroller.append(floor);
  return floor;
}

export type ChatScrollView = ReturnType<typeof createChatScrollView>;

const views = new WeakMap<Element, ChatScrollView>();

/** The view that owns a scroller, for code that only has an element inside it. */
export function chatScrollViewAt(element: Element): ChatScrollView | null {
  for (let at: Element | null = element; at; at = at.parentElement) {
    const view = views.get(at);
    if (view) return view;
  }
  return null;
}

/** Puts the shared controller on a DOM scroller. Nothing else may write its scroll position. */
export function createChatScrollView(pane = "main") {
  let elements: ChatScrollElements | null = null;
  let floor: HTMLElement | null = null;
  let model: ChatScrollModel | null = null;
  let state = initialChatScroll();
  let opened = false;
  let written = 0;
  let hidden = false;
  let anchors: Anchor[] = [];
  let header: {
    readonly element: HTMLElement;
    readonly rowId: string | null;
    readonly until: number;
    top: number;
    rowTop: number;
  } | null = null;
  let seenUsers = new Set<string>();
  /** The bubble of the words being spoken, until the chat's own message stands in its place. */
  let speaking: string | null = null;
  let sending: {
    readonly id: string;
    readonly event: "send" | "retry" | "open";
    /** When its row first appeared. */
    readonly since: number | null;
  } | null = null;
  let entering: { id: string; event: "dequeue" | "remote" } | null = null;
  const own = new Set<string>();
  const queued = new Set<string>();
  /** Our next message has no id until the server shows it. */
  const pendingGuests = new Map<string, { name: string; text: string; queued: boolean }>();
  let guestSequence = 0;
  let frame = 0;
  let quietTimer = 0;
  let selecting = false;
  /** A chat that just opened keeps finding its place until the rows there have real heights. */
  let placing: {
    readonly sent: string | null;
    readonly until: number;
    readonly top: number | null;
  } | null = null;
  let reveal: AbortController | null = null;
  let detach: (() => void) | null = null;

  let pill: ChatScrollPill = { label: null, opens: 0 };
  let pillTimer = 0;
  let pillLeft = -Infinity;
  const listeners = new Set<() => void>();
  const settled = new Set<(settle: ChatSettle) => void>();
  const showPill = (label: ChatScrollPill["label"], opening = false) => {
    if (label === null) pillLeft = opening ? -Infinity : now();
    pill = { label, opens: opening ? pill.opens + 1 : pill.opens };
    for (const listener of listeners) listener();
  };
  const publishPill = (opening: boolean) => {
    const next = state.pill;
    const returning = state.mode === "FREE" && now() - pillLeft < PILL_RETURN_MS;
    if (next === null || pill.label !== null || opening || returning) {
      window.clearTimeout(pillTimer);
      pillTimer = 0;
      if (next !== pill.label) showPill(next, opening);
    } else if (pillTimer === 0) {
      pillTimer = window.setTimeout(() => {
        pillTimer = 0;
        if (state.pill !== null) showPill(state.pill);
      }, PILL_DELAY_MS);
    }
  };

  const viewOf = (dom: ChatScrollElements) => dom.scroller.ownerDocument.defaultView ?? window;
  const now = () => performance.now();

  /** Positions from the scroller's content top, less the chrome over it. */
  const measure = (dom: ChatScrollElements) => {
    const { scroller, inset } = dom;
    const topInset = dom.topInset?.() ?? 0;
    // Read live: a write between two reads moves every rect.
    const readOrigin = () => scroller.getBoundingClientRect().top - scroller.scrollTop + topInset;
    const insetBox = inset.getBoundingClientRect();
    const rows = new Map<string, HTMLElement>();
    for (const element of scroller.querySelectorAll<HTMLElement>(`[${ROW}]`)) {
      const id = element.getAttribute(ROW);
      if (id && !element.parentElement?.closest(`[${ROW}]`)) rows.set(id, element);
    }
    const end = insetBox.top - readOrigin();
    const box = (rowId: string): RowBox | null => {
      const element = rows.get(rowId);
      if (element) {
        const rect = element.getBoundingClientRect();
        const top = rect.top - rowMotionOffset(element) - readOrigin();
        // A list parks rows it hasn't placed far off screen.
        if (rect.height > 0 && top > -1e6) return { top, height: rect.height, exact: true };
      }
      const guess = dom.estimate?.(rowId);
      return guess ? { top: guess.top - topInset, height: guess.height, exact: false } : null;
    };
    return {
      viewport: scroller.clientHeight - topInset - insetBox.height,
      end,
      get origin() {
        return readOrigin();
      },
      rows,
      box,
    };
  };
  type Measured = ReturnType<typeof measure>;

  /** The words, without the row's own spacing. */
  const inner = (measured: Measured, row: ChatScrollRow) => {
    const box = measured.box(row.id);
    const element = box?.exact ? measured.rows.get(row.id) : undefined;
    if (!box || !element) return box;
    const style = getComputedStyle(element);
    const top = Number.parseFloat(style.paddingTop) || 0;
    const bottom = Number.parseFloat(style.paddingBottom) || 0;
    return { ...box, top: box.top + top, height: Math.max(0, box.height - top - bottom) };
  };

  const userRow = (messageId: string | null) =>
    messageId === null
      ? undefined
      : model?.rows.find((row) => row.messageId === messageId || row.id === messageId);

  const readTurn = () => {
    const rows = model?.rows ?? [];
    let first: ChatScrollRow | undefined;
    let status = false;
    for (let index = rows.length - 1; index >= 0; index -= 1) {
      const row = rows[index]!;
      if (row.kind === "status") {
        status = true;
        continue;
      }
      if (row.kind !== "prose" && row.kind !== "answer") {
        return first
          ? { kind: first.kind as "prose" | "answer", answer: first }
          : {
              kind: status || row.kind === "work" ? ("work" as const) : undefined,
              answer: undefined,
            };
      }
      first = row;
    }
    return { kind: first?.kind as "prose" | "answer" | undefined, answer: first };
  };

  const isSelecting = (scroller: HTMLElement) => {
    const selection = scroller.ownerDocument.getSelection();
    return (
      selection !== null &&
      !selection.isCollapsed &&
      selection.anchorNode !== null &&
      scroller.contains(selection.anchorNode)
    );
  };

  const topOf = (measured: Measured, anchor: Anchor) => {
    if (anchor.range?.startContainer.isConnected) {
      const rect = anchor.range.getClientRects()[0];
      if (rect && rect.height > 0) {
        return rect.top - rowMotionOffset(inRow(anchor.range)) - measured.origin;
      }
    }
    if (anchor.element?.isConnected) {
      const rect = anchor.element.getBoundingClientRect();
      const top = rect.top - rowMotionOffset(anchor.element) - measured.origin;
      if (rect.height > 0 && top > -1e6) return top;
    }
    return null;
  };

  /** How far what the reader sees has moved since the last write. */
  const readDelta = (measured: Measured) => {
    if (header) {
      if (now() > header.until) header = null;
      else if (header.element.isConnected) {
        const top = topIn(header.element) - measured.origin;
        return top - header.top;
      } else {
        const box = header.rowId === null ? null : measured.box(header.rowId);
        if (box) return box.top - header.rowTop;
      }
    }
    for (const anchor of anchors) {
      const top = topOf(measured, anchor);
      if (top !== null) return top - anchor.top;
      if (anchor.element === null && anchor.range === null) {
        const box = measured.box(anchor.rowId);
        if (box) return box.top - anchor.top;
      }
    }
    return 0;
  };

  const textAnchor = (dom: ChatScrollElements, rowId: string, element: Element, y: number) => {
    const doc = dom.scroller.ownerDocument;
    const rect = element.getBoundingClientRect();
    const caret = doc.caretPositionFromPoint?.(rect.left + Math.min(24, rect.width / 2), y + 12);
    if (!caret || caret.offsetNode.nodeType !== Node.TEXT_NODE) return null;
    if (!element.contains(caret.offsetNode)) return null;
    const range = doc.createRange();
    const length = caret.offsetNode.textContent?.length ?? 0;
    if (length === 0) return null;
    const offset = Math.min(caret.offset, length - 1);
    range.setStart(caret.offsetNode, offset);
    range.setEnd(caret.offsetNode, offset + 1);
    const text = { node: caret.offsetNode as Text, at: offset };
    return { rowId, element: null, range, text, top: 0 } satisfies Anchor;
  };

  /** Remembers what is on screen, best thing to hold still first. */
  const capture = (dom: ChatScrollElements, measured: Measured) => {
    const from = state.top;
    const to = from + measured.viewport;
    const visible: { id: string; element: HTMLElement; top: number; bottom: number }[] = [];
    for (const [id, element] of measured.rows) {
      const box = measured.box(id);
      if (box?.exact && box.top < to && box.top + box.height > from + 1) {
        visible.push({ id, element, top: box.top, bottom: box.top + box.height });
      }
    }
    if (visible.length === 0) {
      // Nothing is mounted here yet; keep aiming at the same row as its place firms up.
      const aim = anchors[0];
      const box = aim && measured.box(aim.rowId);
      if (aim && box) anchors = [{ rowId: aim.rowId, element: null, range: null, top: box.top }];
      return;
    }
    visible.sort((a, b) => a.top - b.top);
    const next: Anchor[] = [];
    const turn = readTurn();
    const wanted =
      state.mode === "ANSWER_HOLD" || state.mode === "FOLLOW"
        ? turn.answer?.id
        : state.mode === "FREE"
          ? undefined
          : userRow(state.messageId)?.id;
    const preferred = visible.find((row) => row.id === wanted && row.top >= from - 1);
    const push = (row: (typeof visible)[number]) =>
      next.push({ rowId: row.id, element: row.element, range: null, top: row.top });
    if (preferred) push(preferred);
    const clipped = visible[0]!;
    if (clipped.top < from - 1 && clipped.bottom > from) {
      // The row runs past the top, so what is above the fold may change height. Hold a line.
      const offset = rowMotionOffset(clipped.element);
      let block: Element | null = clipped.element;
      for (let depth = 0; block && depth < 12; depth += 1) {
        const children: Element[] = [...block.children];
        const start = children.find((child) => {
          const rect = child.getBoundingClientRect();
          const top = rect.top - offset - measured.origin;
          return rect.height > 0 && top >= from - 1 && top < to;
        });
        if (start) {
          next.push({
            rowId: clipped.id,
            element: start,
            range: null,
            top: topIn(start) - measured.origin,
          });
          break;
        }
        block =
          children.find((child) => {
            const rect = child.getBoundingClientRect();
            const top = rect.top - offset - measured.origin;
            return top < from && top + rect.height > from;
          }) ?? null;
        if (block && block.children.length === 0) break;
      }
      const line = textAnchor(dom, clipped.id, clipped.element, measured.origin + from + offset);
      const lineTop = line && topOf(measured, line);
      if (line && lineTop !== null) {
        const anchor = { ...line, top: lineTop };
        if (preferred) next.push(anchor);
        else next.unshift(anchor);
      }
    }
    for (const row of visible) if (row.top >= from - 1) push(row);
    push(clipped);
    // By row id alone, for when React replaces every element above.
    for (const row of visible) {
      next.push({ rowId: row.id, element: null, range: null, top: row.top });
    }
    anchors = next;
    if (header?.element.isConnected) {
      header.top = topIn(header.element) - measured.origin;
      header.rowTop = (header.rowId === null ? null : measured.box(header.rowId)?.top) ?? 0;
    }
  };

  const frameFor = (
    dom: ChatScrollElements,
    measured: Measured,
    top: number,
    target: ChatScrollRow | undefined,
    startOnly = false,
  ): ChatScrollFrame => {
    const turn = readTurn();
    const message = target && inner(measured, target);
    const answer = turn.answer && inner(measured, turn.answer);
    const card = [...dom.scroller.querySelectorAll<HTMLElement>("[data-request-id]")].findLast(
      (element) => element.getBoundingClientRect().height > 0,
    );
    const cardBox = model?.needsInput ? card?.getBoundingClientRect() : undefined;
    return {
      now: now(),
      viewport: measured.viewport,
      queuedIds: [...queued],
      end: measured.end,
      top,
      message: message
        ? {
            id: target.messageId ?? target.id,
            top: message.top,
            height: startOnly ? 0 : message.height,
          }
        : undefined,
      answerTop: answer?.top,
      kind: turn.kind,
      working: model?.working ?? false,
      selected: model?.held || isSelecting(dom.scroller),
      needsInput: model?.needsInput ?? false,
      reducedMotion: viewOf(dom).matchMedia("(prefers-reduced-motion: reduce)").matches,
      enabled: model?.enabled ?? true,
      card:
        card && cardBox
          ? { top: cardBox.top - rowMotionOffset(card) - measured.origin, height: cardBox.height }
          : undefined,
    };
  };

  /** Room first: without it the browser clamps the position short. */
  const write = (dom: ChatScrollElements) => {
    const room = state.top > 0 ? Math.ceil(state.room) : Math.floor(state.room);
    const height = `${room}px`;
    if (dom.room.style.height !== height) dom.room.style.height = height;
    const reach = `${Math.max(0, state.top, state.end - state.viewport)}px`;
    if (floor && floor.style.top !== reach) floor.style.top = reach;
    const from = dom.scroller.scrollTop;
    if (Math.abs(dom.scroller.scrollTop - state.top) >= 0.5) dom.scroller.scrollTop = state.top;
    written = dom.scroller.scrollTop;
    return written - from;
  };

  const schedule = () => {
    if (!elements || frame) return;
    const view = viewOf(elements);
    frame = view.requestAnimationFrame(() => {
      frame = 0;
      sync(undefined, true);
    });
  };

  const settle = (dom: ChatScrollElements, measured: Measured, cause: ChatSettle["cause"]) => {
    const scrolledBy = write(dom);
    capture(dom, measured);
    publishPill(cause === "open");
    for (const listener of settled) listener({ scrolledBy, cause });
    if (state.mode === "LIFTING") schedule();
    window.clearTimeout(quietTimer);
    const quiet = state.quietUntil - now();
    // The end may have moved on while the reader's own scroll was left alone.
    if (state.mode === "FOLLOW" && quiet > 0) {
      quietTimer = window.setTimeout(() => sync(), quiet + 1);
    }
  };

  /** The reader moved or jumped, so a message still being measured stays where it lands. */
  const takeOver = () => {
    placing = null;
    if (!sending) return;
    state = { ...state, messageId: sending.id };
    sending = null;
  };

  /** Any movement we didn't write is the reader's. */
  const readScroll = (dom: ChatScrollElements, measured: Measured) => {
    const top = dom.scroller.scrollTop;
    const moved = top - written;
    if (Math.abs(moved) < 1) return;
    const max = dom.scroller.scrollHeight - dom.scroller.clientHeight;
    if (max < written && top >= max - 1) {
      // The page got shorter than our place and the browser pulled it back: not the reader.
      written = top;
      return;
    }
    reveal?.abort();
    takeOver();
    state = chatScroll(
      state,
      frameFor(dom, measured, top, undefined),
      moved > 0 ? "scroll" : "input",
    );
    written = top;
  };

  const open = (dom: ChatScrollElements, measured: Measured, current: ChatScrollModel) => {
    opened = true;
    const saved = remembered.get(placeKey(current));
    const users = current.rows.filter((row) => row.kind === "user");
    const last = users.at(-1);
    const start = initialChatScroll();
    const sent = userRow(placing?.sent ?? sending?.id ?? null);
    if (sent && measured.box(sent.id)) {
      placing ??= { sent: sending?.id ?? null, until: now() + PLACE_MS, top: null };
      sending = null;
      state = chatScroll(start, frameFor(dom, measured, 0, sent), "open");
      return;
    }
    placing ??= { sent: null, until: now() + PLACE_MS, top: null };
    if (!saved) {
      const event = users.length === 1 && current.working ? "open" : null;
      if (last && (event || current.openAtLastMessage)) {
        state = chatScroll(start, frameFor(dom, measured, 0, last), event ?? "unread");
      } else state = chatScroll(start, frameFor(dom, measured, 0, last));
      return;
    }
    const anchorBox = saved.anchor && measured.box(saved.anchor.rowId);
    const top =
      (saved.state.mode === "FREE" ? lineTop(measured, saved.line) : null) ??
      (saved.anchor && anchorBox ? anchorBox.top + saved.anchor.offset : saved.state.top);
    if (saved.anchor && anchorBox) {
      anchors = [{ rowId: saved.anchor.rowId, element: null, range: null, top: anchorBox.top }];
    }
    state = { ...saved.state, top };
    const unread =
      saved.state.mode === "FOLLOW"
        ? unreadChatRow(
            current.rows,
            saved.rows,
            (row) => (row.length ?? 0) > (saved.rows.get(row.id) ?? 0),
          )
        : null;
    if (saved.state.mode === "LIFTING") {
      const target = userRow(state.messageId);
      state = chatScroll(state, frameFor(dom, measured, top, target), "finish");
    } else if (unread === "end") {
      state = chatScroll(state, frameFor(dom, measured, top, undefined), "latest");
    } else if (unread) {
      state = chatScroll(
        state,
        frameFor(dom, measured, top, unread, unread.kind !== "user"),
        "unread",
      );
    } else {
      state = chatScroll(
        state,
        frameFor(dom, measured, top, undefined),
        saved.state.mode === "FOLLOW" ? "layout" : "restore",
      );
    }
  };

  /** Where the view starts for a remembered line, once its row is drawn. */
  const lineTop = (measured: Measured, line: Line | null) => {
    const row = line && measured.box(line.rowId)?.exact ? measured.rows.get(line.rowId) : undefined;
    const rect = line && row && findLine(row, line)?.getClientRects()[0];
    return rect && rect.height > 0
      ? rect.top - rowMotionOffset(row ?? null) - measured.origin + line.offset
      : null;
  };

  const place = (dom: ChatScrollElements, measured: Measured, current: ChatScrollModel) => {
    open(dom, measured, current);
    const still = placing?.top != null && Math.abs(placing.top - state.top) < 1;
    const guessed = current.rows.some((row) => {
      const box = measured.box(row.id);
      if (!box) return dom.estimate !== undefined;
      return (
        !box.exact && box.top < state.top + measured.viewport && box.top + box.height > state.top
      );
    });
    if (placing && (now() > placing.until || (still && !guessed))) placing = null;
    else if (placing) {
      placing = { ...placing, top: state.top };
      schedule();
    }
    settle(dom, measured, "open");
  };

  function sync(event?: ChatScrollEvent, painting = false) {
    const dom = elements;
    const current = model;
    if (!dom || !current) return;
    if (dom.scroller.clientHeight === 0) {
      hidden = true;
      return;
    }
    const measured = measure(dom);
    if (measured.viewport <= 0) return;
    if (hidden) {
      // A hidden pane loses its scroll position; ours stands.
      hidden = false;
      written = dom.scroller.scrollTop;
    }
    if (!opened) {
      if (current.rows.length > 0 && !current.rows.some((row) => measured.box(row.id))) {
        schedule();
        return;
      }
      if (current.rows.length === 0 && current.syncing) return;
      place(dom, measured, current);
      return;
    }

    readScroll(dom, measured);
    if (event === "latest") takeOver();
    if (event || sending || entering) placing = null;
    if (placing) {
      place(dom, measured, current);
      return;
    }
    const delta = readDelta(measured);

    let kind: ChatScrollEvent = event ?? "layout";
    let target = userRow(state.messageId);
    const sent = sending && userRow(sending.id);
    const sentBox = sent && measured.box(sent.id);
    if (sent && !sentBox) {
      // The list doesn't know the row yet. Lifting to nothing would lose the lift.
      schedule();
    } else if (!event && sending && sent) {
      const since = sending.since ?? now();
      if (!sentBox?.exact && now() - since < MEASURE_WAIT_MS) {
        sending = { ...sending, since };
        schedule();
        return;
      }
      kind = sending.event;
      target = sent;
      sending = null;
    } else if (!event && entering) {
      const row = userRow(entering.id);
      if (row && !measured.box(row.id)) {
        schedule();
        return;
      }
      if (row) {
        kind = entering.event;
        queued.delete(entering.id);
        target = row;
      }
      entering = null;
    }

    const at = dom.scroller.scrollTop;
    const base = frameFor(dom, measured, kind === "layout" ? at : at + delta, target);
    base.deferLift = !painting;
    if (kind === "layout" && state.mode === "FOLLOW") {
      // Following tracks the end, so a row growing above is not a shift to undo unless the
      // follow ends here.
      const next = chatScroll(state, base, kind);
      const bottom = Math.max(0, measured.end - measured.viewport);
      state =
        next.mode === "FOLLOW" && Math.abs(next.top - bottom) < 1
          ? next
          : chatScroll(state, { ...base, anchorDelta: delta }, kind);
    } else {
      state = chatScroll(state, { ...base, anchorDelta: delta }, kind);
    }
    settle(
      dom,
      measured,
      header ? "reader" : kind === "layout" && state.mode !== "LIFTING" ? "layout" : "move",
    );
  }

  /** The reader took over: a gesture, or a jump they asked for. */
  const release = () => {
    takeOver();
    const dom = elements;
    if (!dom || !opened) return;
    const measured = measure(dom);
    if (measured.viewport <= 0) return;
    state = chatScroll(state, frameFor(dom, measured, dom.scroller.scrollTop, undefined), "input");
    settle(dom, measured, "reader");
  };

  const moveTo = (top: number, event: "input" | "scroll") => {
    const dom = elements;
    if (!dom || !opened) return;
    const measured = measure(dom);
    if (measured.viewport <= 0) return;
    takeOver();
    const bottom = Math.max(0, measured.end - measured.viewport);
    const next = Math.max(0, Math.min(top, Math.max(bottom, state.top)));
    state = chatScroll(state, frameFor(dom, measured, next, undefined), event);
    settle(dom, measured, "reader");
  };

  const placeKey = (current: ChatScrollModel) => `${pane}\0${current.key}`;
  const remember = () => {
    if (!model || !opened) return;
    const first = anchors.find((anchor) => anchor.element === null && anchor.range === null);
    const line = anchors.find((anchor) => anchor.text);
    const key = placeKey(model);
    remembered.delete(key);
    remembered.set(key, {
      state,
      anchor: first ? { rowId: first.rowId, offset: state.top - first.top } : null,
      line: line ? readLine(line, state.top) : null,
      rows: new Map(
        model.rows
          .filter((row) => row.kind !== "status" && !row.moves)
          .map((row) => [row.id, row.length ?? 0]),
      ),
    });
    if (remembered.size > MAX_REMEMBERED) {
      const oldest = remembered.keys().next().value;
      if (oldest !== undefined) remembered.delete(oldest);
    }
  };

  const reset = () => {
    state = initialChatScroll();
    opened = false;
    anchors = [];
    header = null;
    placing = null;
    entering = null;
    seenUsers = new Set();
    speaking = null;
    queued.clear();
    own.clear();
    pendingGuests.clear();
    reveal?.abort();
    if (floor) floor.style.top = "0";
    window.clearTimeout(pillTimer);
    pillTimer = 0;
    if (pill.label !== null) showPill(null, true);
  };

  const view = {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Called whenever the chat has been laid out and scrolled, before it paints. */
    onSettle: (listener: (settle: ChatSettle) => void) => {
      settled.add(listener);
      return () => void settled.delete(listener);
    },
    rowIds: (): readonly string[] => model?.rows.map((row) => row.id) ?? [],
    /** The row the reader just opened or closed something in, held still on screen. */
    toggledRow: () => header?.rowId ?? null,
    readPill: () => pill.label,
    readShownPill: () => pill,
    readState: () => state,
    topInset: () => elements?.topInset?.() ?? 0,

    attach: (next: ChatScrollElements) => {
      detach?.();
      elements = next;
      views.set(next.scroller, view);
      floor = addScrollFloor(next.scroller);
      written = next.scroller.scrollTop;
      const host = viewOf(next);
      const doc = next.scroller.ownerDocument;
      const layout = () => sync();
      const sizes = new host.ResizeObserver(() => insideFrame(layout));
      sizes.observe(next.scroller);
      sizes.observe(next.inset);
      const content = next.scroller.firstElementChild;
      const observeContent = () => {
        for (const child of content?.children ?? []) {
          // Never something resized from inside a resize: our room, or the box a list sizes by
          // style, which the observer below hears.
          const sized = next.estimate
            ? child instanceof host.HTMLElement && child.style.height !== ""
            : child.contains(next.room);
          if (!sized) sizes.observe(child);
        }
      };
      observeContent();
      // A list places rows by style after it measures them, below what a ResizeObserver reports
      // in the same frame.
      const placement = new host.MutationObserver((records) => {
        let moved = false;
        for (const record of records) {
          if (record.type === "childList" && record.target === content) observeContent();
          if (!(record.target instanceof host.Element) || record.target === next.room) continue;
          const row = record.target.closest(`[${ROW}]`);
          moved ||= row === null || (row === record.target && record.type === "attributes");
        }
        if (moved) sync();
      });
      if (content) {
        placement.observe(content, {
          attributes: true,
          attributeFilter: ["style"],
          childList: true,
          subtree: true,
        });
      }
      next.scroller.addEventListener("scroll", layout, { passive: true });
      const visibility = () => {
        if (doc.visibilityState === "hidden" && state.mode === "LIFTING") sync("finish");
      };
      doc.addEventListener("visibilitychange", visibility);
      const selection = () => {
        const was = selecting;
        selecting = isSelecting(next.scroller);
        if (selecting && !was) release();
        else if (was && !selecting) sync();
      };
      doc.addEventListener("selectionchange", selection);
      const stopInput = listenForChatScrollInput(next.scroller, {
        gesture: () => reveal?.abort(),
        release: () => {
          next.onReadUp?.();
          if (next.scroller.scrollTop > 0 || state.mode === "LIFTING") release();
        },
        end: () => sync("latest"),
        toggle: (element) => {
          const rowId = element.closest(`[${ROW}]`)?.getAttribute(ROW) ?? null;
          header = { element, rowId, top: 0, rowTop: 0, until: now() + HEADER_HOLD_MS };
          release();
        },
      });
      detach = () => {
        remember();
        sizes.disconnect();
        placement.disconnect();
        next.scroller.removeEventListener("scroll", layout);
        doc.removeEventListener("visibilitychange", visibility);
        doc.removeEventListener("selectionchange", selection);
        window.clearTimeout(quietTimer);
        stopInput();
        reveal?.abort();
        if (frame) host.cancelAnimationFrame(frame);
        views.delete(next.scroller);
        floor?.remove();
        floor = null;
        frame = 0;
        elements = null;
        opened = false;
        placing = null;
        detach = null;
      };
      sync();
      return () => detach?.();
    },

    /** Called with each render's rows, before paint. */
    update: (next: ChatScrollModel) => {
      const previous = model;
      if (previous && previous.key !== next.key) {
        remember();
        reset();
      }
      model = next;
      const users = next.rows.filter((row) => row.kind === "user");
      const ids = users.map((row) => row.messageId ?? row.id);
      const baseline = !previous || previous.key !== next.key || previous.syncing || next.syncing;
      const lastKnown = users.findLastIndex((row) => seenUsers.has(row.messageId ?? row.id));
      const fresh = baseline ? [] : ids.slice(lastKnown + 1);
      if (speaking !== null && !ids.includes(speaking) && fresh.length > 0) own.add(fresh[0]!);
      const anchored = sending?.id ?? state.messageId;
      if (
        fresh.length > 0 &&
        anchored !== null &&
        own.has(anchored) &&
        !ids.includes(anchored) &&
        seenUsers.has(anchored)
      ) {
        // The server's copy of our own message carries another id here.
        const replacement = fresh.shift()!;
        own.add(replacement);
        if (sending?.id === anchored) sending = { ...sending, id: replacement };
        if (state.messageId === anchored) state = { ...state, messageId: replacement };
      }
      if (pendingGuests.size > 0) {
        for (const row of users.slice(lastKnown + 1)) {
          const arrived = row.messageId ?? row.id;
          if (!row.guest || !fresh.includes(arrived)) continue;
          const guest = row.guest;
          const match = [...pendingGuests].find(
            ([, candidate]) => candidate.name === guest.name && candidate.text === guest.text,
          );
          if (!match) continue;
          const [placeholder, pending] = match;
          pendingGuests.delete(placeholder);
          own.add(arrived);
          if (!pending.queued) sending = { id: arrived, event: "send", since: null };
          else {
            queued.delete(placeholder);
            queued.add(arrived);
            if (state.movedQueues.includes(placeholder))
              state = { ...state, movedQueues: [...state.movedQueues, arrived] };
          }
        }
      }
      const said = users.findLast((row) => row.speaking);
      const saying = said ? (said.messageId ?? said.id) : null;
      if (saying !== null && saying !== speaking && !baseline && state.mode !== "FREE") {
        // Yours like what you type, but said to a chat you may be reading further up.
        own.add(saying);
        sending = { id: saying, event: "send", since: null };
      }
      speaking = saying;
      const started = fresh.find((id) => queued.has(id));
      if (started !== undefined) entering = { id: started, event: "dequeue" };
      else if (fresh.length > 0 && !fresh.some((id) => own.has(id))) {
        entering = { id: fresh[0]!, event: "remote" };
      }
      for (const id of ids) {
        seenUsers.add(id);
        if (entering?.id !== id) queued.delete(id);
      }
      sync();
    },

    send: (messageId: string, event: "send" | "retry" | "open" = "send") => {
      own.add(messageId);
      sending = { id: messageId, event, since: null };
      schedule();
    },
    queue: (messageId: string) => {
      own.add(messageId);
      queued.add(messageId);
      sync("queue");
    },
    // Guest submissions return 204. Match the attribution on the stream, even if a teammate posts first.
    expectGuest: (name: string, text: string, waiting: boolean) => {
      const placeholder = `guest:pending:${++guestSequence}`;
      pendingGuests.set(placeholder, { name, text, queued: waiting });
      if (waiting) {
        queued.add(placeholder);
        sync("queue");
      }
      return () => {
        pendingGuests.delete(placeholder);
        queued.delete(placeholder);
      };
    },
    failed: (messageId: string) => {
      queued.delete(messageId);
      own.delete(messageId);
      if (sending?.id === messageId) sending = null;
      if (state.messageId === messageId) sync("failed");
    },
    latest: () => {
      reveal?.abort();
      sync("latest");
    },
    release,
    /** Ends a jump still on its way, or waiting for what it needs. */
    stopReveal: () => reveal?.abort(),
    isAtEnd: () => {
      if (!elements) return false;
      const measured = measure(elements);
      return measured.end - state.top - measured.viewport < chatScrollTuning.pill;
    },
    /** Whether Home or End has anywhere to go. */
    canTravel: () => {
      if (!elements) return false;
      const measured = measure(elements);
      return state.room > 0 || measured.end > measured.viewport;
    },
    /** Page keys move the reader through this instead of the element. */
    pageContainer: () => {
      const dom = elements;
      if (!dom) return null;
      return {
        // A page is what shows, not what the composer covers.
        getBoundingClientRect: () => ({ height: Math.max(0, measure(dom).viewport) }),
        clientHeight: dom.scroller.clientHeight,
        scrollHeight: dom.scroller.scrollHeight,
        get scrollTop() {
          return dom.scroller.scrollTop;
        },
        set scrollTop(top: number) {
          moveTo(top, top > dom.scroller.scrollTop ? "scroll" : "input");
        },
      };
    },
    /**
     * Takes the reader to a place they asked for. The target is read again each frame, because
     * a list learns real heights as it goes.
     */
    reveal: async (
      target: () => number | null,
      options: {
        readonly animated?: boolean;
        readonly signal?: AbortSignal;
        /** Loads what the target needs, once the reader has let go of the end. */
        readonly prepare?: ((signal: AbortSignal) => Promise<unknown> | undefined) | undefined;
      } = {},
    ) => {
      const dom = elements;
      if (!dom) return false;
      reveal?.abort();
      const attempt = new AbortController();
      reveal = attempt;
      options.signal?.addEventListener("abort", () => attempt.abort(), { once: true });
      const { signal } = attempt;
      const host = viewOf(dom);
      const go = (progress: number, from: number) => {
        const top = target();
        if (top !== null) moveTo(from + (top - from) * progress, "input");
        return top;
      };
      release();
      const loading = options.prepare?.(signal);
      if (loading) {
        await loading;
        await new Promise<void>((resolve) => host.requestAnimationFrame(() => resolve()));
        if (signal.aborted) return false;
      }
      const from = dom.scroller.scrollTop;
      if (options.animated) {
        await animatePageScroll(
          (progress) => void go(progress, from),
          signal,
          getPageScrollEnv(host),
        );
      }
      let still = 0;
      let last: number | null = null;
      for (let tries = 0; tries < 30 && still < 2 && !signal.aborted; tries += 1) {
        const top = go(1, from);
        still = top !== null && last !== null && Math.abs(top - last) < 1 ? still + 1 : 0;
        last = top;
        await new Promise<void>((resolve) => host.requestAnimationFrame(() => resolve()));
      }
      if (reveal === attempt) reveal = null;
      return !signal.aborted && last !== null;
    },
    /** Where `element` would sit with its top `share` of the way down the visible chat. */
    offsetOf: (element: Element, share = 0.35) => {
      const dom = elements;
      if (!dom?.scroller.contains(element)) return null;
      const measured = measure(dom);
      const rect = element.getBoundingClientRect();
      const spare = Math.max(0, measured.viewport - rect.height);
      return rect.top - rowMotionOffset(element) - measured.origin - spare * share;
    },
    offsetOfRow: (rowId: string, share = 0.35) => {
      const dom = elements;
      if (!dom) return null;
      const measured = measure(dom);
      const box = measured.box(rowId);
      return box && box.top - Math.max(0, measured.viewport - box.height) * share;
    },
  };
  return view;
}
