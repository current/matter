import {
  BOT_LANDING,
  botLandingBlockDelayMs,
  botLandingEnd,
} from "@t3tools/client-runtime/matter/bot-landing";

import { observeResize } from "~/lib/observeResize";

const ROW = "[data-matter-bot-presentation] [data-timeline-row-id]";
const TYPING = '[data-timeline-row-kind="working"]';
const GHOST = "data-mbc-landing-ghost";

interface Glide {
  readonly keyframes: Keyframe[];
  readonly startedAt: number;
}

interface Landing {
  /** When the reply landed, or last grew. */
  at: number;
  glide: Glide | null;
  /** Stops following the reply's growth as it streams. */
  stop: (() => void) | null;
}

let landing: Landing | null = null;

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The list's own box for a row: it clips what the row paints, so motion goes on it. */
const cellOf = (row: Element) =>
  row.closest<HTMLElement>(".messages-timeline-row-frame")?.parentElement ?? null;

function rowById(id: string) {
  for (const row of document.querySelectorAll<HTMLElement>(ROW)) {
    if (row.dataset.timelineRowId === id) return row;
  }
  return null;
}

/** The typing row as it is on screen now, kept for the frame it is removed in. */
export function botTypingRowOnScreen(): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-matter-bot-presentation] ${TYPING}`);
}

function clearGhosts() {
  for (const ghost of document.querySelectorAll(`[${GHOST}]`)) ghost.remove();
}

/** A run started: nothing of the last one may linger over its typing row. */
export function botTypingEntered() {
  clearGhosts();
}

/**
 * A reply arrived while its run was watched: room opens under the typing row's old place, the
 * bubble rises out of it and its blocks fade in. Transforms, clips and opacity only, so the
 * list's measured heights and the reader's scroll are never touched.
 */
export function playBotReplyLanding(rowId: string, scrollTopBefore: number | null) {
  landing?.stop?.();
  const arrival: Landing = { at: performance.now(), glide: null, stop: null };
  landing = arrival;
  let tries = 0;
  let held: Animation | null = null;
  const start = () => {
    const row = rowById(rowId);
    const cell = row && cellOf(row);
    if (!row || !cell) {
      // LegendList mounts a new row a commit after its data.
      if (tries++ < 4) requestAnimationFrame(start);
      return;
    }
    if (reducedMotion()) {
      row.animate({ opacity: [0, 1] }, { duration: BOT_LANDING.reducedFadeMs, easing: "ease-out" });
      return;
    }
    const typing = row.closest(".messages-timeline-scroll")?.querySelector<HTMLElement>(TYPING);
    const typingCell = typing ? cellOf(typing) : null;
    const room = typingCell
      ? typingCell.getBoundingClientRect().top - cell.getBoundingClientRect().top
      : 0;
    if (typingCell && room <= 0 && tries++ < 4) {
      // Not laid out below the reply yet: keep the reply unseen for the frame it takes.
      held ??= row.animate({ opacity: [0, 0] }, { duration: 200 });
      requestAnimationFrame(start);
      return;
    }
    held?.cancel();
    const elapsed = performance.now() - arrival.at;
    const timing = { duration: BOT_LANDING.roomMs, easing: BOT_LANDING.ease } as const;
    const seek = (animation: Animation) => {
      animation.currentTime = Math.min(elapsed, 48);
      return animation;
    };
    seek(
      row.animate(
        { opacity: [0, 1] },
        { duration: BOT_LANDING.bubbleFadeMs, easing: "ease-out", fill: "backwards" },
      ),
    );
    const bubble = row.querySelector<HTMLElement>("[data-thread-find-text]");
    if (bubble) {
      seek(
        bubble.animate(
          {
            transform: ["translate(-6px, 5px) scale(0.97)", "none"],
            transformOrigin: ["0% 0%", "0% 0%"],
          },
          timing,
        ),
      );
      const blocks = bubble.querySelectorAll<HTMLElement>(".chat-markdown > *");
      blocks.forEach((block, index) => {
        seek(
          block.animate(
            { opacity: [0, 1] },
            {
              duration: BOT_LANDING.blockFadeMs,
              delay: botLandingBlockDelayMs(index, blocks.length),
              easing: "ease-out",
              fill: "backwards",
            },
          ),
        );
      });
    }
    arrival.stop = followGrowth(bubble ?? cell, arrival);
    if (!typingCell || room <= 0) return;
    // At the end the list scrolled to keep it: then the rows above made the room, not the
    // typing row, so they glide up and it holds still.
    const scroller = row.closest<HTMLElement>(".messages-timeline-scroll");
    const lifted =
      scroller && scrollTopBefore !== null
        ? Math.max(0, Math.min(room, scroller.scrollTop - scrollTopBefore))
        : 0;
    const content = cell.parentElement;
    if (lifted > 0.5 && content) {
      seek(content.animate({ translate: [`0 ${lifted}px`, "0 0"] }, timing));
    }
    const box = bubble ?? cell;
    const round = radiiOf(box);
    const closed = Math.min(room, box.offsetHeight);
    seek(box.animate({ clipPath: [inset(0, closed, round), inset(0, 0, round)] }, timing));
    const keyframes: Keyframe[] = [{ translate: `0 ${-room}px` }, { translate: "0 0" }];
    seek(typingCell.animate(keyframes, timing));
    arrival.glide = { keyframes, startedAt: performance.now() - Math.min(elapsed, 48) };
  };
  start();
}

/** A clip that keeps the box's own corners, so a bubble is whole and rounded while it opens. */
const inset = (right: number, bottom: number, round: string) =>
  `inset(0px ${Math.max(0, right)}px ${Math.max(0, bottom)}px 0px round ${round})`;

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

/** How much of a box its computed `inset()` clip still closes, from the right and the bottom. */
function closedOf(box: Element) {
  const clip = getComputedStyle(box).clipPath;
  if (!clip.startsWith("inset(")) return { right: 0, bottom: 0 };
  const sides = (
    clip
      .slice(6)
      .split("round")[0]
      ?.match(/-?[\d.]+(?=px)/g) ?? []
  ).map(Number);
  return { right: sides[1] ?? sides[0] ?? 0, bottom: sides[2] ?? sides[0] ?? 0 };
}

/** The y of a computed `translate`. */
const translateY = (value: string) => Number.parseFloat(value.split(" ")[1] ?? "") || 0;

/** Ends whatever moves `property` on `element`, so the next step starts from where it had got to. */
function takeOver(element: Element, property: string) {
  for (const animation of element.getAnimations()) {
    const effect = animation.effect;
    if (effect instanceof KeyframeEffect && effect.getKeyframes().some((key) => property in key)) {
      animation.cancel();
    }
  }
}

/**
 * A reply that streams grows a line or a block at a time: each step opens like the landing did,
 * from wherever the last step had got to, so the bubble and the typing row never snap.
 */
function followGrowth(box: HTMLElement, arrival: Landing): () => void {
  let width = box.offsetWidth;
  let height = box.offsetHeight;
  const stop = observeResize(box, () => {
    const wider = box.offsetWidth - width;
    const grown = box.offsetHeight - height;
    width = box.offsetWidth;
    height = box.offsetHeight;
    if ((grown < 2 && wider < 2) || !box.isConnected) return;
    const typing = box.closest(".messages-timeline-scroll")?.querySelector<HTMLElement>(TYPING);
    const typingCell = typing ? cellOf(typing) : null;
    // Whatever is still closed from the last step stays closed, and this step adds to it.
    const closed = closedOf(box);
    takeOver(box, "clipPath");
    const timing = { duration: BOT_LANDING.roomMs, easing: BOT_LANDING.ease } as const;
    const round = radiiOf(box);
    box.animate(
      {
        clipPath: [
          inset(closed.right + Math.max(0, wider), closed.bottom + Math.max(0, grown), round),
          inset(0, 0, round),
        ],
      },
      timing,
    );
    if (!typingCell || grown < 2) return;
    const behind = -translateY(getComputedStyle(typingCell).translate);
    takeOver(typingCell, "translate");
    const keyframes: Keyframe[] = [{ translate: `0 ${-(behind + grown)}px` }, { translate: "0 0" }];
    typingCell.animate(keyframes, timing);
    arrival.at = performance.now();
    arrival.glide = { keyframes, startedAt: arrival.at };
  });
  // A reply is done streaming long before this; a row the list recycles must not be followed.
  const timer = setTimeout(stop, 120_000);
  return () => {
    clearTimeout(timer);
    stop();
  };
}

/** Where the rows stood, taken while a run is live: what its end moves is measured against it. */
export interface BotRowsSnapshot {
  readonly rows: ReadonlyMap<
    string,
    {
      readonly frame: Element;
      /** Its box in the list, then its bubble's top, in the list's own coordinates. */
      readonly cellTop: number;
      readonly top: number;
      readonly bottom: number;
    }
  >;
  /** Where the list's content starts inside its scroller, whatever the scroll. */
  readonly contentOffset: number;
}

/** The scroller's last scroll the reader or the list made, so only this commit's shift is new. */
let watched: { scroller: HTMLElement; scrollTop: number; stop: () => void } | null = null;

function watchScroll(scroller: HTMLElement) {
  if (watched?.scroller === scroller) {
    watched.scrollTop = scroller.scrollTop;
    return;
  }
  watched?.stop();
  const onScroll = () => {
    if (watched?.scroller === scroller) watched.scrollTop = scroller.scrollTop;
  };
  scroller.addEventListener("scroll", onScroll, { passive: true });
  watched = {
    scroller,
    scrollTop: scroller.scrollTop,
    stop: () => scroller.removeEventListener("scroll", onScroll),
  };
}

const contentOffsetOf = (content: Element, scroller: HTMLElement) =>
  content.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;

/** A row's mark in its list's own coordinates, which no running transform changes. */
function placeOf(row: HTMLElement, cell: HTMLElement) {
  let top = cell.offsetTop;
  let mark: HTMLElement | null = row.querySelector<HTMLElement>("[data-thread-find-text]");
  while (mark && mark !== cell) {
    top += mark.offsetTop;
    const parent: Element | null = mark.offsetParent;
    mark = parent instanceof HTMLElement && cell.contains(parent) ? parent : null;
  }
  return { cellTop: cell.offsetTop, top, bottom: cell.offsetTop + cell.offsetHeight };
}

export function botRowsOnScreen(): BotRowsSnapshot | null {
  const rows = new Map<string, { frame: Element; cellTop: number; top: number; bottom: number }>();
  let scroller: HTMLElement | null = null;
  let content: HTMLElement | null = null;
  for (const row of document.querySelectorAll<HTMLElement>(ROW)) {
    const id = row.dataset.timelineRowId;
    const frame = row.closest(".messages-timeline-row-frame");
    const cell = frame?.parentElement;
    if (!id || !frame || !cell) continue;
    rows.set(id, { frame, ...placeOf(row, cell) });
    scroller ??= row.closest<HTMLElement>(".messages-timeline-scroll");
    content ??= cell.parentElement;
  }
  if (!scroller || !content) return null;
  watchScroll(scroller);
  return { rows, contentOffset: contentOffsetOf(content, scroller) };
}

function glide(element: HTMLElement, by: number) {
  if (Math.abs(by) < 0.5) return;
  const behind = translateY(getComputedStyle(element).translate);
  takeOver(element, "translate");
  element.animate(
    { translate: [`0 ${behind + by}px`, "0 0"] },
    { duration: BOT_LANDING.roomMs, easing: BOT_LANDING.ease },
  );
}

/**
 * The run ended: the typing row's room closes and the turn drops its interim lines. Each dropped
 * line fades where it stood, and every row glides from where it was on screen to where the list
 * and the browser's scroll clamp put it, so the reader at the end and the one above it both see
 * one move, measured once.
 */
export function playBotTurnSettle(before: BotRowsSnapshot | null, left: readonly string[]) {
  if (!before || reducedMotion()) return;
  let content: HTMLElement | null = null;
  let tries = 0;
  // Shared with the late watcher, so a shift is glided once whoever sees it first.
  const seat = { at: before.contentOffset };
  const settle = () => {
    const moves: { cell: HTMLElement; by: number }[] = [];
    let last: { was: number; now: number } | null = null;
    for (const row of document.querySelectorAll<HTMLElement>(`${ROW}:not(${TYPING})`)) {
      const cell = cellOf(row);
      const was = row.dataset.timelineRowId ? before.rows.get(row.dataset.timelineRowId) : null;
      if (!cell || !was) continue;
      content ??= cell.parentElement;
      const now = placeOf(row, cell);
      moves.push({ cell, by: was.top - now.top });
      if (!last || now.bottom > last.now) last = { was: was.bottom, now: now.bottom };
    }
    if (!content) return;
    const scroller = content.closest<HTMLElement>(".messages-timeline-scroll");
    const most = Math.max(0, ...moves.map((move) => Math.abs(move.by))) + 120;
    // The list re-seats its content and the browser clamps the scroll of a chat that got
    // shorter: both move every row on screen, down when positive.
    const shift =
      scroller && watched?.scroller === scroller
        ? contentOffsetOf(content, scroller) - seat.at - (scroller.scrollTop - watched.scrollTop)
        : 0;
    const pulled = Math.abs(shift) > 0.5 && Math.abs(shift) <= most ? shift : 0;
    if (tries === 0 && scroller) followLateShift(content, scroller, seat);
    if (scroller && watched?.scroller === scroller && pulled !== 0) {
      seat.at = contentOffsetOf(content, scroller);
      watched.scrollTop = scroller.scrollTop;
    }
    if (pulled === 0 && !moves.some((move) => Math.abs(move.by) > 1)) {
      // The list lays its rows out again a step after their data.
      if (tries++ < 6) {
        if (tries === 1) queueMicrotask(settle);
        else requestAnimationFrame(settle);
      }
      return;
    }
    for (const move of moves) glide(move.cell, move.by - pulled);
    // The list takes a dropped line away in the same step it re-seats the rest: its copy fades
    // where the line stood on screen.
    for (const id of left) {
      const was = before.rows.get(id);
      if (!was || was.frame.isConnected) continue;
      const ghost = ghostOf(was.frame, content, was.cellTop);
      ghost.style.translate = `0 ${-pulled}px`;
      ghost
        .animate(
          { opacity: [1, 0] },
          { duration: BOT_LANDING.leaveFadeMs, easing: "ease-out", fill: "forwards" },
        )
        .addEventListener("finish", () => ghost.remove());
    }
    const typing = document.querySelector<HTMLElement>(`[${GHOST}="typing"]`);
    if (typing && last) {
      holdOnScreen(typing, content.getBoundingClientRect().top + last.now);
      glide(typing, last.was - last.now - pulled);
    }
  };
  settle();
}

/**
 * The list gives up the ended run's room a moment after its rows: every row on screen then moves
 * at once, and glides there instead. A reader's own scroll is not a shift.
 */
function followLateShift(content: HTMLElement, scroller: HTMLElement, seat: { at: number }) {
  const stop = observeResize(content, () => {
    if (watched?.scroller !== scroller) return;
    const now = contentOffsetOf(content, scroller);
    const shift = now - seat.at - (scroller.scrollTop - watched.scrollTop);
    seat.at = now;
    watched.scrollTop = scroller.scrollTop;
    if (Math.abs(shift) < 1 || Math.abs(shift) > 200) return;
    for (const row of content.querySelectorAll<HTMLElement>("[data-timeline-row-id]")) {
      const cell = cellOf(row);
      if (cell) glide(cell, -shift);
    }
  });
  setTimeout(stop, 1_500);
}

/** Puts a fixed copy at a viewport y, whatever box an ancestor makes it hang from. */
function holdOnScreen(ghost: HTMLElement, top: number) {
  ghost.style.top = `${top}px`;
  const drawn = ghost.getBoundingClientRect().top - translateY(getComputedStyle(ghost).translate);
  if (Math.abs(drawn - top) > 0.5) ghost.style.top = `${top - (drawn - top)}px`;
}

function ghostOf(frame: Element, content: HTMLElement, top: number, kind = "") {
  const ghost = document.createElement("div");
  ghost.setAttribute(GHOST, kind);
  ghost.setAttribute("aria-hidden", "true");
  ghost.inert = true;
  ghost.style.cssText = `position:absolute;left:0;right:0;top:${top}px;pointer-events:none;`;
  ghost.append(frame.cloneNode(true));
  content.append(ghost);
  return ghost;
}

/** The run ended: its reply has stopped growing. */
function stopFollowing() {
  // The last chunk and the run's end can share a frame: let that step start first.
  const stop = landing?.stop;
  if (stop) setTimeout(stop, 500);
}

/**
 * The run ended and React took the typing row away: a copy of it fades where it was (words,
 * then the face after a beat), still on the reply's glide when the reply is landing.
 */
export function playBotTypingExit(typing: HTMLElement | null, alsoArrived: boolean) {
  stopFollowing();
  const frame = typing?.closest(".messages-timeline-row-frame");
  if (!frame || reducedMotion()) return;
  clearGhosts();
  // The list reuses a removed row's box, so the copy goes beside the rows, under the last one.
  let content: HTMLElement | null = null;
  let bottom = 0;
  for (const row of document.querySelectorAll<HTMLElement>(`${ROW}:not(${TYPING})`)) {
    const cell = cellOf(row);
    const end = cell?.getBoundingClientRect().bottom ?? 0;
    if (cell?.parentElement && end > bottom) {
      bottom = end;
      content = cell.parentElement;
    }
  }
  if (!content) return;
  // Past the list's end it would make the chat taller and scroll it, so it hangs outside the
  // scroller and rides the viewport.
  const scroller = content.closest<HTMLElement>(".messages-timeline-scroll");
  const ghost = ghostOf(frame, scroller?.parentElement ?? content, 0, "typing");
  const box = content.getBoundingClientRect();
  ghost.style.position = "fixed";
  ghost.style.right = "auto";
  ghost.style.width = `${box.width}px`;
  ghost.style.left = `${box.left}px`;
  const drawn = ghost.getBoundingClientRect().left;
  if (Math.abs(drawn - box.left) > 0.5) ghost.style.left = `${box.left * 2 - drawn}px`;
  holdOnScreen(ghost, bottom);
  const sinceReply = landing ? performance.now() - landing.at : null;
  const glide = landing?.glide;
  if (!alsoArrived && glide && botLandingEnd(sinceReply) === "handover") {
    const follow = ghost.animate(glide.keyframes, {
      duration: BOT_LANDING.roomMs,
      easing: BOT_LANDING.ease,
    });
    follow.currentTime = performance.now() - glide.startedAt;
  }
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
  const done = () => ghost.remove();
  out.addEventListener("finish", done);
  out.addEventListener("cancel", done);
}
