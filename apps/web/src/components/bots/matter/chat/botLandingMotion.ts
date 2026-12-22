import {
  BOT_LANDING,
  botLandingBlockDelayMs,
  botLandingEnd,
} from "@t3tools/client-runtime/matter/bot-landing";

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
    arrival.stop = followGrowth(cell, arrival);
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
    seek(cell.animate({ clipPath: [`inset(0 0 ${room}px 0)`, "inset(0 0 0px 0)"] }, timing));
    const keyframes: Keyframe[] = [{ translate: `0 ${-room}px` }, { translate: "0 0" }];
    seek(typingCell.animate(keyframes, timing));
    arrival.glide = { keyframes, startedAt: performance.now() - Math.min(elapsed, 48) };
  };
  start();
}

/** The bottom of a computed `inset()` clip, and the y of a computed `translate`. */
const insetBottom = (clip: string) => Number.parseFloat(clip.match(/-?[\d.]+px/g)?.[2] ?? "") || 0;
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
function followGrowth(cell: HTMLElement, arrival: Landing): () => void {
  let height = cell.offsetHeight;
  const observer = new ResizeObserver(() => {
    const grown = cell.offsetHeight - height;
    height = cell.offsetHeight;
    if (grown < 2 || !cell.isConnected) return;
    const typing = cell.parentElement?.querySelector<HTMLElement>(TYPING);
    const typingCell = typing ? cellOf(typing) : null;
    // Whatever is still closed from the last step stays closed, and this step adds to it.
    const closed = insetBottom(getComputedStyle(cell).clipPath);
    const behind = typingCell ? -translateY(getComputedStyle(typingCell).translate) : 0;
    takeOver(cell, "clipPath");
    const timing = { duration: BOT_LANDING.roomMs, easing: BOT_LANDING.ease } as const;
    cell.animate({ clipPath: [`inset(0 0 ${closed + grown}px 0)`, "inset(0 0 0px 0)"] }, timing);
    if (!typingCell) return;
    takeOver(typingCell, "translate");
    const keyframes: Keyframe[] = [{ translate: `0 ${-(behind + grown)}px` }, { translate: "0 0" }];
    typingCell.animate(keyframes, timing);
    arrival.at = performance.now();
    arrival.glide = { keyframes, startedAt: arrival.at };
  });
  observer.observe(cell);
  // A reply is done streaming long before this; a row the list recycles must not be followed.
  const timer = setTimeout(() => observer.disconnect(), 120_000);
  return () => {
    clearTimeout(timer);
    observer.disconnect();
  };
}

/**
 * The typing row's room closes when it leaves, and at the end of a chat the browser then pulls
 * every row down by it in one frame. The rows glide there instead; a reader anywhere else is not
 * scrolled, so nothing moves for them.
 */
function settleShift(content: HTMLElement) {
  const scroller = content.closest<HTMLElement>(".messages-timeline-scroll");
  if (!scroller) return;
  let scrollTop = scroller.scrollTop;
  const observer = new ResizeObserver(() => {
    const pulled = scrollTop - scroller.scrollTop;
    scrollTop = scroller.scrollTop;
    if (pulled < 1 || pulled > 200) return;
    const behind = -translateY(getComputedStyle(content).translate);
    takeOver(content, "translate");
    content.animate(
      { translate: [`0 ${-(behind + pulled)}px`, "0 0"] },
      { duration: BOT_LANDING.roomMs, easing: BOT_LANDING.ease },
    );
  });
  observer.observe(content);
  setTimeout(() => observer.disconnect(), 400);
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
  settleShift(content);
  const ghost = document.createElement("div");
  ghost.setAttribute(GHOST, "");
  ghost.setAttribute("aria-hidden", "true");
  ghost.inert = true;
  ghost.style.cssText = `position:absolute;left:0;right:0;top:${bottom - content.getBoundingClientRect().top}px;pointer-events:none;`;
  ghost.append(frame.cloneNode(true));
  content.append(ghost);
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
