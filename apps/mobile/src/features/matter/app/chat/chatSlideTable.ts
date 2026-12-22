import { createContext, use, useLayoutEffect, useState } from "react";
import type { View } from "react-native";
import {
  type AnimatedRef,
  makeMutable,
  measure,
  runOnUI,
  scrollTo,
  type SharedValue,
} from "react-native-reanimated";

import { duoStageBubbleMax } from "./bot/duoStage";
import type { ChatEndState } from "./ChatMotionHeight";

type SlideView = AnimatedRef<View>;

/** How far a part's outer view and the words inside it stand from their places, in points. */
export interface SlideShift {
  readonly x: number;
  readonly y: number;
  /** The words' own, against the outer view that cuts them. */
  readonly innerX: number;
  readonly innerY: number;
}

/** A bubble's fill while its size is on the way, from the bubble's own top left corner. */
export interface SlideFill {
  readonly left: number;
  readonly right: number;
  readonly bottom: number;
  /** The square each rounded corner is drawn in. */
  readonly corner: number;
}

interface Box {
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Something in a row that wraps: a reply's block, a card (`words`), what follows a bubble
 * (`after`), or the bubble's fill. `side` is the pane edge a fill hugs.
 */
export type SlidePart =
  | {
      readonly kind: "words" | "after";
      readonly view: SlideView;
      readonly shift: SharedValue<SlideShift | null>;
    }
  | {
      readonly kind: "fill";
      readonly view: SlideView;
      readonly fill: SharedValue<SlideFill | null>;
      readonly side: "leading" | "trailing";
      /** The text is so large that bubbles take the whole column. */
      readonly whole: boolean;
    };

interface ListedPart {
  readonly id: number;
  readonly part: SlidePart;
  was: Box | null;
}

interface ListedRow {
  readonly id: number;
  view: SlideView | null;
  shift: SharedValue<number> | null;
  parts: ListedPart[];
  was: Box | null;
}

/** A part as the slide moves it: `above` is what the parts over it in its row grew by. */
interface MovingPart {
  readonly part: SlidePart;
  readonly above: number;
  readonly grown: number;
  /** The most room its words may leave at its foot while it still has lines to lose. */
  readonly spare: number;
  readonly was: Box;
  readonly now: Box;
}

interface MovingRow {
  readonly shift: SharedValue<number>;
  /** How far the row stands from its place as the slide begins. */
  readonly away: number;
  readonly parts: ReadonlyArray<MovingPart>;
}

interface PaneStop {
  readonly pane: number;
  /** Where the live edge draws this pane's wrap whole. */
  readonly at: number;
}

interface SlideTable {
  readonly from: PaneStop;
  readonly to: PaneStop;
  readonly rows: ReadonlyArray<MovingRow>;
  rest: number;
  /** How far the list has yet to scroll for the line being read; until it does the rows stand it. */
  owed: number;
}

/** What the slide moves, kept on the UI thread. */
export interface ChatSlideState {
  readonly rows: SharedValue<ListedRow[]>;
  readonly table: SharedValue<SlideTable | null>;
  /** The pane's width the rows are laid out for; -1 until they first are. */
  readonly pane: SharedValue<number>;
  /** The first line a reader scrolled up can see, as the rows began to rewrap. */
  readonly reading: SharedValue<{
    readonly part: number;
    readonly top: number;
    readonly shift: number;
    /** The list's offset then: the mount that rewraps the rows moves it, before or after they land. */
    readonly y: number;
  } | null>;
  /** The line the last slide held and where that left the list: unscrolled, the next holds it too. */
  readonly kept: SharedValue<{ readonly part: number; readonly y: number } | null>;
}

export function makeChatSlideState(): ChatSlideState {
  return {
    rows: makeMutable<ListedRow[]>([]),
    table: makeMutable<SlideTable | null>(null),
    pane: makeMutable(-1),
    reading: makeMutable<ChatSlideState["reading"]["value"]>(null),
    kept: makeMutable<ChatSlideState["kept"]["value"]>(null),
  };
}

// Negative, so none is ever a Reanimated mapper's: they share a shared value's listeners.
let lastId = 0;
export const nextSlideId = () => --lastId;

/** The listed row its parts are in. */
export const ChatSlideRowContext = createContext<{
  readonly state: ChatSlideState;
  readonly row: number;
} | null>(null);

function rowOf(state: ChatSlideState, id: number): ListedRow {
  "worklet";
  const listed = state.rows.value.find((row) => row.id === id);
  if (listed !== undefined) return listed;
  const row: ListedRow = { id, view: null, shift: null, parts: [], was: null };
  state.rows.value = [...state.rows.value, row];
  return row;
}

/** Lists a transcript row, which the slide moves whole; `view` is its content. */
export function useSlideRow(
  state: ChatSlideState | undefined,
  view: SlideView,
  shift: SharedValue<number>,
) {
  const [row] = useState(nextSlideId);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- lists the row with the slide's UI-thread table
  useLayoutEffect(() => {
    if (state === undefined) return;
    runOnUI(() => {
      "worklet";
      const listed = rowOf(state, row);
      listed.view = view;
      listed.shift = shift;
    })();
    return () => {
      runOnUI(() => {
        "worklet";
        state.rows.value = state.rows.value.filter((listed) => listed.id !== row);
      })();
    };
  }, [state, row, view, shift]);
  const [value] = useState(() => (state === undefined ? null : { state, row }));
  return value;
}

/** Lists `part` under the row it is in. */
export function useSlidePart(part: SlidePart) {
  const listing = use(ChatSlideRowContext);
  const [id] = useState(nextSlideId);
  const { kind, view } = part;
  const shift = part.kind === "fill" ? null : part.shift;
  const fill = part.kind === "fill" ? part.fill : null;
  const side = part.kind === "fill" ? part.side : "leading";
  const whole = part.kind === "fill" && part.whole;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- lists the part with the slide's UI-thread table
  useLayoutEffect(() => {
    if (listing === null) return;
    const { state, row } = listing;
    runOnUI(() => {
      "worklet";
      const listed = rowOf(state, row);
      const moved: SlidePart | null =
        kind === "fill"
          ? fill && { kind, view, fill, side, whole }
          : shift && { kind, view, shift };
      if (moved !== null) listed.parts.push({ id, part: moved, was: null });
    })();
    return () => {
      runOnUI(() => {
        "worklet";
        const listed = state.rows.value.find((other) => other.id === row);
        if (listed) listed.parts = listed.parts.filter((other) => other.id !== id);
      })();
    };
  }, [listing, id, kind, view, shift, fill, side, whole]);
}

function boxOf(view: SlideView | null): Box | null {
  "worklet";
  const box = view === null ? null : measure(view);
  return box === null ? null : { top: box.pageY, width: box.width, height: box.height };
}

/** Within half a page of the screen, so a long chat costs a slide no more than a short one. */
function isNear(box: Box, page: number) {
  "worklet";
  return box.top + box.height > -page / 2 && box.top < page * 1.5;
}

/** What the header covers: a line under it is not the one being read. */
const READING_TOP = 64;

/** Notes what each row measures at the wrap the slide leaves, before the render that rewraps it. */
export function noteSlideRows(state: ChatSlideState, page: number, y: number) {
  "worklet";
  const kept = state.kept.value;
  const same = kept !== null && Math.abs(kept.y - y) < 1 ? kept.part : null;
  const rank = (part: number, top: number) => {
    if (part === same) return -1;
    return top >= READING_TOP ? top : 1e6 - top;
  };
  let reading: ChatSlideState["reading"]["value"] = null;
  for (const row of state.rows.value) {
    const seen = boxOf(row.view);
    const near = seen !== null && isNear(seen, page);
    row.was = seen && { ...seen, top: seen.top - (row.shift?.value ?? 0) };
    for (const listed of row.parts) {
      const { part } = listed;
      const box = near ? boxOf(part.view) : null;
      const shift = part.kind === "fill" ? null : part.shift.value;
      // Rows and parts are put in order by where they are laid out.
      listed.was = box && { ...box, top: box.top - (shift?.y ?? 0) };
      if (box === null || part.kind !== "words") continue;
      const top = box.top + (shift?.innerY ?? 0);
      if (reading !== null && rank(listed.id, top) >= rank(reading.part, reading.top)) continue;
      const moved = (row.shift?.value ?? 0) + (shift === null ? 0 : shift.y + shift.innerY);
      reading = { part: listed.id, top, shift: moved, y };
    }
  }
  state.reading.value = reading;
}

function restRows(table: SlideTable) {
  "worklet";
  for (const { shift, parts } of table.rows) {
    if (shift.value !== -table.owed) shift.value = -table.owed;
    for (const { part } of parts) {
      if (part.kind === "fill") part.fill.value = null;
      else if (part.shift.value !== null) part.shift.value = null;
    }
  }
}

/** Drops every move at once: the rows stand where they are laid out. */
export function dropSlideTable(state: ChatSlideState) {
  "worklet";
  const table = state.table.value;
  if (table === null) return;
  state.table.value = null;
  table.owed = 0;
  restRows(table);
}

const REST = 0.5;

/** A continuous corner of the bubble's radius runs this far along each edge. */
const FILL_CORNER = 31;

/** A fill's live width: a reply follows the pane until it fits its words, a sent one shares the way. */
function fillWidth(moving: MovingPart, table: SlideTable, edge: number) {
  "worklet";
  const { part, was, now } = moving;
  if (part.kind !== "fill") return 0;
  if (part.side === "trailing") return now.width + table.rest * (was.width - now.width);
  let natural = Number.MAX_VALUE;
  if (was.width < duoStageBubbleMax(table.from.pane, part.whole) - 1) natural = was.width;
  if (now.width < duoStageBubbleMax(table.to.pane, part.whole) - 1) {
    natural = Math.min(natural, now.width);
  }
  return Math.min(natural, duoStageBubbleMax(edge, part.whole));
}

/** Moves the rows to where the pane's live edge has them. Runs every frame of the slide. */
export function moveSlideTable(state: ChatSlideState, edge: number) {
  "worklet";
  const table = state.table.value;
  if (table === null) return;
  const { from, to } = table;
  const way = (edge - from.at) / (to.at - from.at);
  const rest =
    Math.abs(to.at - from.at) < 1 || Math.abs(edge - to.at) < REST
      ? 0
      : 1 - Math.min(1, Math.max(0, way));
  if (rest === 0) {
    if (table.rest !== 0 || table.owed !== 0) restRows(table);
    table.rest = 0;
    return;
  }
  table.rest = rest;
  for (const { shift, away, parts } of table.rows) {
    shift.value = rest * away - table.owed;
    // How far a bubble's live edge cuts into the words it holds.
    let cutX = 0;
    for (const moving of parts) {
      const { part, was, now, grown } = moving;
      const y = -rest * moving.above;
      if (part.kind === "fill") {
        const width = fillWidth(moving, table, edge);
        const over = Math.max(0, now.width - width);
        cutX = part.side === "leading" ? -over : over;
        if (Math.abs(was.width - now.width) < REST && Math.abs(grown) < REST) continue;
        // Read again each frame: a reply can still be streaming into it.
        const live = measure(part.view) ?? now;
        const left = part.side === "leading" ? 0 : live.width - width;
        part.fill.value = {
          left,
          right: left + width,
          bottom: live.height - rest * grown,
          corner: Math.min(
            FILL_CORNER,
            Math.min(was.height, now.height) / 2,
            Math.min(was.width, now.width) / 2,
          ),
        };
        continue;
      }
      const x = part.kind === "after" ? 0 : cutX;
      const cutY = part.kind === "after" ? 0 : -rest * Math.max(0, grown);
      const lowered = part.kind === "after" ? 0 : Math.max(0, -rest * grown - moving.spare);
      const down = y + cutY + lowered;
      if (x === 0 && down === 0 && cutY === 0 && part.shift.value === null) continue;
      part.shift.value = { x, y: down, innerX: -x, innerY: -cutY };
    }
  }
}

/** How many frames a landing waits for its rows to mount before it scrolls anyway. */
const MOUNT_FRAMES = 6;

/**
 * Scrolls the list to `to` the frame after the rows' new wrap has mounted, and stands the rows down
 * in the same frame. The mount itself moves the list by what grew over the row it anchors (`grown`),
 * a row it picks by the offset it finds, so no scroll sent ahead of it can always come out right.
 */
function payScroll(end: ChatEndState, table: SlideTable, from: number, to: number, grown: number) {
  "worklet";
  let frames = 0;
  const pay = () => {
    const state = end.slide;
    const scroll = end.scroll.value;
    if (state.table.value !== table || scroll === null) return;
    frames += 1;
    const mounted = Math.abs(grown) <= REST || Math.abs(end.scrollY.value - from) > REST;
    if (!mounted && frames < MOUNT_FRAMES) {
      requestAnimationFrame(pay);
      return;
    }
    end.scrollY.value = to;
    scrollTo(scroll.list, 0, to, false);
    for (const { shift } of table.rows) shift.value += table.owed;
    table.owed = 0;
  };
  requestAnimationFrame(pay);
}

/**
 * As the rows' new wrap lands: reads what every row and part grew by and stands them where the old
 * wrap had them, so from here to the slide's end only transforms change. The end holds still for a
 * reader who follows it, and the line being read for one who scrolled up.
 */
export function landSlideTable(
  end: ChatEndState,
  pane: number,
  edge: number,
  page: number,
  stage: boolean,
) {
  "worklet";
  const state = end.slide;
  const before = state.table.value;
  const reading = state.reading.value;
  state.reading.value = null;
  const left = state.pane.value;
  state.pane.value = pane;
  dropSlideTable(state);
  if (!stage || left < 0) return;
  // Under Reduce Motion the edge is there already, and only the line being read is left to hold.
  if (Math.abs(edge - pane) < REST && reading === null) return;
  const measured: Array<{ readonly row: ListedRow; readonly was: Box; readonly grown: number }> =
    [];
  for (const row of state.rows.value) {
    const now = row.was === null ? null : boxOf(row.view);
    if (row.was !== null && now !== null) {
      measured.push({ row, was: row.was, grown: now.height - row.was.height });
    }
    row.was = null;
  }
  measured.sort((a, b) => a.was.top - b.was.top);
  const rows: Array<{ row: ListedRow; above: number; parts: MovingPart[] }> = [];
  let above = 0;
  let held: number | null = null;
  for (const { row, was, grown } of measured) {
    const near = isNear(was, page);
    const parts: MovingPart[] = [];
    const listed = near
      ? [...row.parts].sort(
          (a, b) =>
            (a.was?.top ?? 0) - (b.was?.top ?? 0) ||
            (a.part.kind === "fill" ? 0 : 1) - (b.part.kind === "fill" ? 0 : 1),
        )
      : [];
    let inside = 0;
    for (const { id, part, was: old } of listed) {
      const now = old === null ? null : boxOf(part.view);
      if (old === null || now === null) continue;
      if (reading !== null && reading.part === id) held = above + inside;
      const change = now.height - old.height;
      // Losing many lines, a paragraph that begins off the page would leave the page blank.
      const spare = old.top < READING_TOP ? page / 6 : Number.MAX_VALUE;
      parts.push({ part, above: inside, grown: change, spare, was: old, now });
      if (part.kind !== "fill") inside += change;
    }
    if (near) rows.push({ row, above, parts });
    above += grown;
  }
  const pinned = end.pinned.value;
  const scroll = end.scroll.value;
  const holds =
    !pinned && held !== null && reading !== null && scroll !== null && !end.dragging.value;
  const to = holds ? reading!.y + held! - reading!.shift : end.scrollY.value;
  const mounted = holds && Math.abs(end.scrollY.value - reading!.y) > REST;
  let grownOver = 0;
  if (holds && !mounted) {
    // The mount will hold the first row that reaches in over the list's top.
    for (const { was, grown } of measured) {
      if (was.top + was.height > -scroll!.over) break;
      grownOver += grown;
    }
  }
  const anchor = pinned || held === null ? above : held;
  const back = before !== null && before.from.pane === pane;
  const table: SlideTable = {
    from: back ? before.to : { pane: left, at: edge },
    to: back ? before.from : { pane, at: pane },
    rows: rows.flatMap(({ row, above: over, parts }) =>
      row.shift === null ? [] : [{ shift: row.shift, away: anchor - over, parts }],
    ),
    rest: 0,
    owed: to - end.scrollY.value - grownOver,
  };
  state.table.value = table;
  moveSlideTable(state, edge);
  state.kept.value = holds ? { part: reading!.part, y: to } : null;
  if (holds) payScroll(end, table, reading!.y, to, grownOver);
}
