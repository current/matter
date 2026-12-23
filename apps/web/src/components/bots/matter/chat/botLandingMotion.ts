import { BOT_LANDING } from "@t3tools/client-runtime/matter/bot-landing";

import {
  moveRow,
  type PlayedSprings,
  playSprings,
  rowMotion,
  rowMotionOffset,
  springFrom,
  stopRow,
} from "../../../chat/chatRowMotion";
import { type ChatSettle, chatScrollViewAt } from "../../../chat/chatScrollView";

const ROW = "[data-matter-bot-presentation] [data-timeline-row-id]";
const TYPING = '[data-timeline-row-kind="working"]';
const GHOST = "data-mbc-landing-ghost";
/** The typing row's key among the watched rows, whatever id its run gives it. */
const TYPING_ID = "typing";

/** A row where the list has put it, in the scroller's content, without its motion. */
interface Place {
  readonly cell: HTMLElement;
  readonly frame: Element;
  /** The bubble's top, or the cell's for a row without one: it is what the reader sees move. */
  readonly top: number;
  readonly cellTop: number;
  readonly bottom: number;
  readonly bubble: HTMLElement | null;
  readonly width: number;
  readonly height: number;
}

interface Watch {
  readonly scroller: HTMLElement;
  readonly stop: () => void;
  places: ReadonlyMap<string, Place>;
  /** Rows gone since the run was live, with the motion they had. */
  readonly gone: Map<string, { readonly place: Place; readonly motion: PlayedSprings | undefined }>;
  /** Replies whose rows the list has yet to mount. */
  readonly landing: Set<string>;
  /** Interim lines the settling turn drops, until the list takes them away. */
  readonly leaving: Set<string>;
  readonly fading: Set<HTMLElement>;
  /** The run ended, and the list has yet to take its typing row away. */
  exiting: boolean;
  /** The reply that may still grow as it streams, and how far its bubble is closed: right, bottom. */
  growing: string | null;
  opening: PlayedSprings | null;
  ghost: HTMLElement | null;
  until: number;
}

let watch: Watch | null = null;

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

function readPlaces(scroller: HTMLElement): Map<string, Place> {
  const places = new Map<string, Place>();
  const origin = scroller.getBoundingClientRect().top - scroller.scrollTop;
  for (const row of scroller.querySelectorAll<HTMLElement>(ROW)) {
    const frame = row.closest(".messages-timeline-row-frame");
    const cell = frame?.parentElement;
    const id = row.matches(TYPING) ? TYPING_ID : row.dataset.timelineRowId;
    if (!id || !frame || !cell) continue;
    const box = cell.getBoundingClientRect();
    // The list parks boxes it isn't using far above.
    if (box.height === 0 || box.top < -1e5) continue;
    const bubble = row.querySelector<HTMLElement>("[data-thread-find-text]");
    const from = origin + rowMotionOffset(cell);
    places.set(id, {
      cell,
      frame,
      bubble,
      top: (bubble ?? cell).getBoundingClientRect().top - from,
      cellTop: box.top - from,
      bottom: box.bottom - from,
      width: bubble?.offsetWidth ?? 0,
      height: bubble?.offsetHeight ?? 0,
    });
  }
  return places;
}

/** Keeps every row's place for as long as a run is live, so whatever moves it can be glided. */
export function watchBotRows() {
  const row = document.querySelector(ROW);
  const scroller = row?.closest<HTMLElement>(".messages-timeline-scroll");
  if (!scroller) return;
  if (watch?.scroller === scroller) {
    watch.until = Infinity;
    return;
  }
  watch?.stop();
  const view = chatScrollViewAt(scroller);
  if (!view) return;
  watch = {
    scroller,
    stop: view.onSettle(reseat),
    places: readPlaces(scroller),
    gone: new Map(),
    landing: new Set(),
    leaving: new Set(),
    fading: new Set(),
    exiting: false,
    growing: null,
    opening: null,
    ghost: null,
    until: Infinity,
  };
}

function stopWatching() {
  watch?.stop();
  watch = null;
}

/**
 * The chat was laid out and scrolled again: every row starts from where it was on screen and
 * glides to its new place. The reader's own scroll, folds and jumps are theirs, and move nothing.
 */
function reseat({ scrolledBy, cause }: ChatSettle) {
  const now = watch;
  if (!now) return;
  if (performance.now() > now.until) {
    stopWatching();
    return;
  }
  const before = now.places;
  const after = readPlaces(now.scroller);
  now.places = after;
  const motions = new Map([...before].map(([id, place]) => [id, rowMotion(place.cell)] as const));
  for (const [id, place] of before) {
    if (after.has(id)) continue;
    now.gone.set(id, { place, motion: motions.get(id) });
    stopRow(place.cell);
  }
  const scrolled = cause === "layout" ? scrolledBy : 0;
  const still = cause === "open" || cause === "reader" || reducedMotion() || document.hidden;
  const most = now.scroller.clientHeight;
  for (const [id, place] of after) {
    const was = before.get(id);
    if (!was) {
      stopRow(place.cell);
      continue;
    }
    const by = was.top - place.top + scrolled;
    const moved = !still && Math.abs(by) >= 0.5 && Math.abs(by) < most;
    if (!moved && was.cell === place.cell) continue;
    const motion = motions.get(id);
    if (moved || motion) moveRow(place.cell, moved ? by : 0, motion);
    else stopRow(place.cell);
  }
  if (!still) grow(now, before, after);
  if (now.exiting) fadeTyping(now, scrolled);
  followGhost(now, before, after, scrolled);
  for (const id of now.leaving) fadeLeft(now, id);
  for (const line of now.fading) {
    line.style.top = `${Number.parseFloat(line.style.top) + scrolled}px`;
  }
  for (const id of now.landing) land(now, id);
}

/** Before the paint, once the scroll controller has read this commit's layout: reads are free then. */
function reseatSoon() {
  queueMicrotask(() => reseat({ scrolledBy: 0, cause: "layout" }));
}

/** Replies arrived while their run was watched: each fades in with a small rise. */
export function playBotReplyLanding(rowIds: readonly string[]) {
  watchBotRows();
  if (!watch) return;
  for (const id of rowIds) watch.landing.add(id);
  reseatSoon();
}

function land(now: Watch, id: string) {
  const place = now.places.get(id);
  if (!place) return;
  now.landing.delete(id);
  now.growing = id;
  now.opening = null;
  const reduced = reducedMotion();
  place.frame.animate(
    { opacity: [0, 1] },
    {
      duration: reduced ? BOT_LANDING.reducedFadeMs : BOT_LANDING.fadeMs,
      delay: reduced ? 0 : BOT_LANDING.fadeDelayMs,
      easing: "ease-out",
      fill: "backwards",
    },
  );
  if (!reduced) moveRow(place.cell, BOT_LANDING.risePx);
}

/** A reply that streams opens each new line on the spring that moves the typing row off it. */
function grow(now: Watch, before: Watch["places"], after: Watch["places"]) {
  const was = now.growing === null ? undefined : before.get(now.growing);
  const place = now.growing === null ? undefined : after.get(now.growing);
  const bubble = place?.bubble;
  if (!was?.bubble || !place || !bubble) return;
  const wider = Math.max(0, place.width - was.width);
  const taller = Math.max(0, place.height - was.height);
  if (wider < 2 && taller < 2) return;
  const last = now.opening;
  last?.animation.cancel();
  const round = radiiOf(bubble);
  const opening = playSprings(
    bubble,
    (at) => {
      const [right, bottom] = last?.at(at) ?? [];
      return [springFrom(right, wider), springFrom(bottom, taller)];
    },
    ([right = 0, bottom = 0]) => ({
      clipPath: `inset(0px ${right.toFixed(2)}px ${bottom.toFixed(2)}px 0px round ${round})`,
    }),
  );
  now.opening = opening;
  opening.animation.addEventListener("finish", () => {
    if (now.opening === opening) now.opening = null;
  });
}

function radiiOf(box: Element) {
  const style = getComputedStyle(box);
  return [
    style.borderTopLeftRadius,
    style.borderTopRightRadius,
    style.borderBottomRightRadius,
    style.borderBottomLeftRadius,
  ]
    .map((radius) => radius.split(" ")[0] || "0px")
    .join(" ");
}

/** A run started: nothing of the last one may linger over its typing row. */
export function botTypingEntered() {
  for (const ghost of document.querySelectorAll(`[${GHOST}="${TYPING_ID}"]`)) ghost.remove();
}

function ghostOf(frame: Element, kind: string) {
  const ghost = document.createElement("div");
  ghost.setAttribute(GHOST, kind);
  ghost.setAttribute("aria-hidden", "true");
  ghost.inert = true;
  ghost.style.cssText = "position:absolute;left:0;right:0;pointer-events:none;";
  const copy = frame.cloneNode(true) as Element;
  // The scroll controller must not take the copy for the row.
  for (const row of copy.querySelectorAll("[data-timeline-row-id]")) {
    row.removeAttribute("data-timeline-row-id");
  }
  ghost.append(copy);
  return ghost;
}

/** The turn settled without these interim lines: each fades where it stood on screen. */
function fadeLeft(now: Watch, id: string) {
  const line = now.gone.get(id);
  const content = [...now.places.values()][0]?.cell.parentElement;
  if (!line || !content) return;
  now.leaving.delete(id);
  const ghost = ghostOf(line.place.frame, "line");
  const inset =
    content.getBoundingClientRect().top -
    now.scroller.getBoundingClientRect().top +
    now.scroller.scrollTop;
  ghost.style.top = `${line.place.cellTop + (line.motion?.at(performance.now())[0]?.x ?? 0) - inset}px`;
  content.append(ghost);
  now.fading.add(ghost);
  ghost
    .animate(
      { opacity: [1, 0] },
      { duration: BOT_LANDING.leaveFadeMs, easing: "ease-out", fill: "forwards" },
    )
    .addEventListener("finish", () => {
      now.fading.delete(ghost);
      ghost.remove();
    });
}

/** The run ended: its interim lines leave, and the rows glide wherever that puts them. */
export function playBotTurnSettle(left: readonly string[]) {
  if (!watch) return;
  watch.until = performance.now() + BOT_LANDING.settleWindowMs;
  if (!reducedMotion()) for (const id of left) watch.leaving.add(id);
  reseatSoon();
}

/** The typing row's copy keeps its place under the last row, on the same glide. */
function followGhost(
  now: Watch,
  before: Watch["places"],
  after: Watch["places"],
  scrolled: number,
) {
  const { ghost } = now;
  if (!ghost?.isConnected) return;
  const by = endOf(before) - endOf(after) + scrolled;
  // A finished reply's spacing settles by a few px: following that would turn the copy back.
  if (Math.abs(by) < BOT_LANDING.settleSlackPx) return;
  const motion = rowMotion(ghost);
  // Still on its way down as the turn settles upward: it fades before it could come back.
  if (by > 0 && (motion?.at(performance.now())[0]?.x ?? 0) < -1) return;
  ghost.style.top = `${Number.parseFloat(ghost.style.top) - by}px`;
  moveRow(ghost, by, motion);
}

const endOf = (places: Watch["places"]) =>
  Math.max(0, ...[...places].map(([id, place]) => (id === TYPING_ID ? 0 : place.bottom)));

/** The run ended and React took the typing row away: a copy of it fades where it was. */
export function playBotTypingExit() {
  if (!watch || reducedMotion()) return;
  botTypingEntered();
  watch.gone.delete(TYPING_ID);
  watch.exiting = true;
}

/** Words first, then the face after a beat. */
function fadeTyping(now: Watch, scrolled: number) {
  const left = now.gone.get(TYPING_ID);
  const parent = now.scroller.parentElement;
  const content = [...now.places.values()][0]?.cell.parentElement;
  if (!left || !parent || !content) return;
  now.exiting = false;
  // In the list it would make the chat taller and scroll it, so it hangs outside the scroller.
  const ghost = ghostOf(left.place.frame, TYPING_ID);
  const box = content.getBoundingClientRect();
  const top = now.scroller.getBoundingClientRect().top - now.scroller.scrollTop;
  const wanted = { left: box.left, top: top + left.place.cellTop + scrolled };
  Object.assign(ghost.style, {
    position: "fixed",
    right: "auto",
    width: `${box.width}px`,
    left: `${wanted.left}px`,
    top: `${wanted.top}px`,
  });
  parent.append(ghost);
  // An ancestor can be the box a fixed element hangs from.
  const drawn = ghost.getBoundingClientRect();
  ghost.style.left = `${wanted.left * 2 - drawn.left}px`;
  ghost.style.top = `${wanted.top * 2 - drawn.top}px`;
  if (left.motion) moveRow(ghost, 0, left.motion);
  now.ghost = ghost;
  const words = ghost.querySelector<HTMLElement>(".mbc-typing-body");
  words?.animate(
    { opacity: [1, 0] },
    { duration: BOT_LANDING.wordsOutMs, easing: "ease-out", fill: "forwards" },
  );
  const face = ghost.querySelector<HTMLElement>(".mbc-typing-face") ?? ghost;
  const out = face.animate(
    { opacity: [1, 0], scale: [1, 0.9] },
    {
      duration: BOT_LANDING.faceOutMs,
      delay: BOT_LANDING.faceBeatMs,
      easing: "ease-in",
      fill: "forwards",
    },
  );
  const done = () => {
    stopRow(ghost);
    ghost.remove();
  };
  out.addEventListener("finish", done);
  out.addEventListener("cancel", done);
}
