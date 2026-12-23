import {
  holdRow,
  type PlayedSprings,
  playSprings,
  rowGhost,
  springFrom,
  stopRow,
} from "./chatRowMotion";
import type { ChatScrollView } from "./chatScrollView";

const SPEED = 2;
/** The list may measure and place new rows for several frames after a fold. */
const WATCH_MS = 500;
/** A row is at full strength once this much of it shows. */
const FADE_PX = 28;
const REDUCED_FADE_MS = 120;

/** A row's cell in the list, in the list's own coordinates and without any motion. */
interface Place {
  readonly cell: HTMLElement;
  readonly frame: HTMLElement;
  readonly top: number;
  readonly height: number;
}
type Places = ReadonlyMap<string, Place>;

interface Leaving extends Place {
  readonly inside: boolean;
  /** Where the rows under the fold began then. */
  readonly edge: number;
}

interface Fold {
  readonly view: ChatScrollView;
  readonly scroller: HTMLElement;
  readonly stop: () => void;
  timer: number;
  /** Every row id, and the mounted rows, from before the click that is still to show. */
  pending: { readonly ids: readonly string[]; readonly places: Places } | null;
  /** The row the fold hangs from, which holds still. */
  line: string;
  inside: ReadonlySet<string>;
  /** Where the rows under the fold rest while it is closed, which can be past its first row's top. */
  shut: number;
  /** Rows that showed under the line before the click, from its top. */
  readonly before: Map<string, Leaving>;
  /** Copies of those the list has since let go: rows of the fold, or rows it pushed away. */
  ghosts: Leaving[];
  /** Where the rows under the fold begin on screen, from the line's top. */
  edge: ((now: number) => { readonly x: number; readonly v: number }) | null;
  playing: Animation[];
  moving: HTMLElement[];
  /** Cells of opening rows, which the pointer passes through. */
  opening: HTMLElement[];
  /** How the list last placed the rows under the line, once they are drawn. */
  drawn: string | null;
}

let fold: Fold | null = null;

let clockFrame: CSSNumberish | null = null;
let clockTime = 0;
/** One time for everything read in a frame, so all the rows of a fold keep one edge. */
function frameClock() {
  const frame = document.timeline.currentTime;
  if (frame !== clockFrame) {
    clockFrame = frame;
    clockTime = performance.now();
  }
  return clockTime;
}

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const clamp = (value: number, most: number) => Math.max(0, Math.min(most, value));

function readPlaces(view: ChatScrollView, scroller: HTMLElement): Places {
  // The list keeps a row it dropped mounted a little longer.
  const ids = new Set(view.rowIds());
  const places = new Map<string, Place>();
  for (const row of scroller.querySelectorAll<HTMLElement>("[data-timeline-row-id]")) {
    const frame = row.closest<HTMLElement>(".messages-timeline-row-frame");
    const cell = frame?.parentElement;
    const id = row.dataset.timelineRowId;
    if (!id || !frame || !cell || !ids.has(id)) continue;
    const top = Number.parseFloat(cell.style.top);
    const { height } = cell.getBoundingClientRect();
    // The list parks boxes it isn't using far above.
    if (height > 0 && top > -1e5) places.set(id, { cell, frame, top, height });
  }
  return places;
}

/** Where the rows under the fold begin, from the line's top. */
function edgeOf(places: Places, line: Place, inside: ReadonlySet<string>) {
  let below = Infinity;
  let end = line.height;
  for (const [id, { top, height }] of places) {
    if (top <= line.top) continue;
    if (inside.has(id)) end = Math.max(end, top + height - line.top);
    else below = Math.min(below, top - line.top);
  }
  return below === Infinity ? end : below;
}

function endOpening(at: Fold) {
  for (const cell of at.opening) cell.style.pointerEvents = "";
  at.opening = [];
}

function clear(at: Fold) {
  endOpening(at);
  for (const animation of at.playing) animation.cancel();
  for (const cell of at.moving) stopRow(cell);
  for (const { cell } of at.ghosts) cell.remove();
  at.playing = [];
  at.moving = [];
  at.ghosts = [];
}

function endFold() {
  if (!fold) return;
  window.clearTimeout(fold.timer);
  fold.stop();
  clear(fold);
  fold = null;
}

/** The reader opens or closes a fold: call before its rows change. */
export function noteFoldToggle(view: ChatScrollView, scroller: HTMLElement | null) {
  if (!scroller || document.hidden) return;
  if (fold?.scroller !== scroller) {
    endFold();
    fold = {
      view,
      scroller,
      stop: view.onSettle(settled),
      timer: 0,
      pending: null,
      line: "",
      inside: new Set(),
      shut: 0,
      before: new Map(),
      ghosts: [],
      edge: null,
      playing: [],
      moving: [],
      opening: [],
      drawn: null,
    };
  }
  fold.pending = { ids: view.rowIds(), places: readPlaces(view, scroller) };
  window.clearTimeout(fold.timer);
  fold.timer = window.setTimeout(endFold, WATCH_MS);
}

/** The chat was laid out and scrolled again, and has yet to paint. */
function settled() {
  if (fold?.pending) begin(fold, fold.pending, fold.view.rowIds());
  if (fold) draw(fold);
}

/** The click's rows are in: finds the fold as the one stretch of rows that differs. */
function begin(
  at: Fold,
  { ids: was, places }: NonNullable<Fold["pending"]>,
  ids: readonly string[],
) {
  let start = 0;
  while (start < ids.length && ids[start] === was[start]) start += 1;
  if (start === ids.length && start === was.length) return;
  at.pending = null;
  let tail = 0;
  const most = Math.min(ids.length, was.length) - start;
  while (tail < most && ids.at(-1 - tail) === was.at(-1 - tail)) tail += 1;
  const id = ids[start - 1] ?? "";
  const line = places.get(id);
  if (!line) return endFold();

  const added = ids.slice(start, ids.length - tail);
  const removed = new Set(was.slice(start, was.length - tail));
  const edge = edgeOf(places, line, removed);
  // The same fold turns back from where it is; any other starts from rest.
  if (at.line !== id || !at.edge) at.edge = () => ({ x: edge, v: 0 });
  if (removed.size === 0) at.shut = edge;
  else if (at.line !== id) at.shut = 0;
  at.line = id;
  at.inside = new Set(added);
  clear(at);
  at.drawn = null;
  at.before.clear();
  if (reducedMotion()) return;
  const view = Math.max(edge, roomUnder(at, line));
  for (const [row, place] of places) {
    const top = place.top - line.top;
    const inside = removed.has(row);
    // A row of the fold that only changed its id is already drawn.
    if (top <= 0 || top > view || (inside && added.length > 0)) continue;
    at.before.set(row, { ...place, top, edge, inside });
  }
}

/** How much of the chat shows from the line's top down. */
const roomUnder = (at: Fold, line: Place) =>
  at.scroller.getBoundingClientRect().bottom - line.cell.getBoundingClientRect().top;

/** Puts every row on the way to its place, again whenever the list places rows differently. */
function draw(at: Fold) {
  if (at.pending || !at.edge) return;
  const places = readPlaces(at.view, at.scroller);
  const line = places.get(at.line);
  if (!line) return endFold();
  const edge = edgeOf(places, line, at.inside);
  if (at.inside.size === 0) at.shut = edge;
  const drawn = [...places]
    .filter(([, { top }]) => top > line.top)
    .map(([id, { top, height }]) => `${id} ${top - line.top} ${height}`)
    .join();
  if (drawn === at.drawn) return;
  const first = at.drawn === null;
  at.drawn = drawn;
  if (reducedMotion()) {
    if (first) for (const id of at.inside) fadeIn(places.get(id)?.frame);
    return;
  }

  const was = at.edge;
  // Past the chat's foot nothing shows, so a tall fold only travels that far.
  const room = Math.max(line.height, roomUnder(at, line));
  const rest = Math.min(edge, room);
  const from = (now: number) => {
    const { x, v } = was(now);
    return [springFrom({ x: Math.min(x, room), v }, -rest)];
  };
  for (const animation of at.playing) animation.cancel();
  for (const cell of at.moving) stopRow(cell);
  endOpening(at);
  at.playing = [];
  at.moving = [];

  for (const [id, row] of at.before) {
    if (places.has(id)) continue;
    at.before.delete(id);
    const cell = rowGhost(row.frame);
    Object.assign(cell.style, {
      top: `${line.top + row.top}px`,
      height: `${row.height}px`,
      contain: "layout style paint",
    });
    line.cell.parentElement?.append(cell);
    at.ghosts.push({ ...row, cell, frame: cell.firstElementChild as HTMLElement });
  }

  const play = (element: HTMLElement, frame: (edge: number) => Keyframe): PlayedSprings => {
    const motion = playSprings(element, from, ([left = 0]) => frame(rest + left), {
      speed: SPEED,
      now: frameClock,
    });
    at.playing.push(motion.animation);
    at.edge = (now) => {
      const [left] = motion.at(now);
      return { x: rest + (left?.x ?? 0), v: left?.v ?? 0 };
    };
    return motion;
  };
  /** Shows a row down to the edge: its cell clips, and its words stay where they are. */
  const uncover = ({ cell, frame, height }: Place, top: number) => {
    const hidden = (edge: number) => clamp(top + height - edge, height);
    const start = Math.max(top, at.shut);
    const fade = clamp(top + height - start, FADE_PX) || 1;
    play(cell, (edge) => ({
      translate: `0 ${(-hidden(edge)).toFixed(2)}px`,
      opacity: clamp((edge - start) / fade, 1),
    }));
    play(frame, (edge) => ({ translate: `0 ${hidden(edge).toFixed(2)}px` }));
  };
  /** Carries a row under the fold, which the list has `placed` from the line. */
  const carry = (cell: HTMLElement, placed: number) => {
    stopRow(cell);
    at.moving.push(cell);
    holdRow(
      cell,
      play(cell, (edge) => ({ translate: `0 ${(edge - placed).toFixed(2)}px` })),
    );
  };

  for (const [id, place] of places) {
    const top = place.top - line.top;
    if (top <= 0) continue;
    if (!at.inside.has(id)) carry(place.cell, edge);
    else if (top < room) {
      // Its cell starts out over the line, which would lose its hover.
      place.cell.style.pointerEvents = "none";
      at.opening.push(place.cell);
      uncover(place, top);
    }
  }
  for (const ghost of at.ghosts) {
    if (ghost.inside) uncover(ghost, ghost.top);
    else carry(ghost.cell, ghost.edge);
  }
  // Everything is on one spring, so any of them ends the fold.
  const done = at.playing[0];
  done?.addEventListener("finish", () => {
    if (at.playing[0] !== done) return;
    for (const { cell } of at.ghosts) cell.remove();
    at.ghosts = [];
    endOpening(at);
  });
}

function fadeIn(frame: HTMLElement | undefined) {
  frame?.animate({ opacity: [0, 1] }, { duration: REDUCED_FADE_MS, easing: "ease-out" });
}
