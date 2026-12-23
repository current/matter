import {
  mergeStatusTextTail,
  planStatusTextChange,
  STATUS_TEXT_MOTION,
  statusSweepMs,
  statusTextGlide,
  statusTextPartText,
  statusTextStaggerMs,
  statusTextWords,
  type StatusTextPart,
} from "@t3tools/client-runtime/matter/status-text";

import { matterShimmerSeconds } from "./matterShimmer";
import { observeResize } from "./observeResize";

// status-text.css pads each word by this much.
const PAD = 2;
const GLIDE = "matter-status-glide";

interface Edges {
  readonly left: number;
  readonly right: number;
}

interface Piece {
  readonly part: StatusTextPart;
  readonly element: HTMLElement;
  readonly now?: HTMLElement;
  readonly was?: HTMLElement;
  /** Where its text starts and ends in the new layout. */
  left: number;
  right: number;
}

/** One phrase change, split so every row changing in a commit reads, then writes, together. */
interface Change {
  before(): void;
  build(): void;
  after(): void;
  run(): void;
}

interface Controller {
  begin(): Change | null;
}

const bezier = (points: readonly number[]) => `cubic-bezier(${points.join(",")})`;
const px = (value: number) => `${value}px`;
const edgesOf = (element: Element | Range): Edges => {
  const box = element.getBoundingClientRect();
  return { left: box.left, right: box.right };
};

const waiting = new Set<Controller>();
const controllers = new WeakMap<Element, { show(text: string, live: boolean): void }>();
let reducedMotion: MediaQueryList | null = null;

// Two layouts for all the rows that change in one commit, where reading and writing row by row
// would lay the page out once per row.
function flush() {
  const changes: Change[] = [];
  for (const controller of waiting) {
    const change = controller.begin();
    if (change) changes.push(change);
  }
  waiting.clear();
  for (const change of changes) change.before();
  for (const change of changes) change.build();
  for (const change of changes) change.after();
  for (const change of changes) change.run();
}

function request(controller: Controller) {
  if (waiting.size === 0) queueMicrotask(flush);
  waiting.add(controller);
}

function span(className: string, text: string | null, ink: boolean) {
  const element = document.createElement("span");
  element.className = className;
  if (text !== null) element.textContent = text;
  if (ink) element.setAttribute("data-mst-ink", "");
  return element;
}

/** Text drawn over the phrase: generated content, so the phrase's own text is all the DOM holds. */
function overlay(className: string, text: string, ink: boolean) {
  const element = span(className, null, ink);
  element.dataset.text = text;
  return element;
}

/** Where each word of a resting phrase is drawn, cut or not. */
function wordEdges(node: ChildNode | null, words: ReadonlyArray<string>, start: number) {
  const range = document.createRange();
  let at = 0;
  let previous = start;
  return words.map((word): Edges => {
    const from = node instanceof Text && word ? node.data.indexOf(word, at) : -1;
    if (!(node instanceof Text) || from < 0) return { left: previous, right: previous };
    at = from + word.length;
    range.setStart(node, from);
    range.setEnd(node, at);
    const edges = edgesOf(range);
    previous = edges.right;
    return edges;
  });
}

function glide(
  element: Element,
  movePx: number,
  sweepMs: number,
  waitMs: number,
  anchor: "start" | "end",
  ink?: { readonly from: number; readonly to: number },
) {
  for (const animation of element.getAnimations()) if (animation.id === GLIDE) animation.cancel();
  const timing = statusTextGlide(movePx, sweepMs, anchor);
  if (!timing) return null;
  // `translate`, so a follower keeps its own transform.
  const animation = element.animate(
    [
      { translate: `${-movePx}px 0`, ...(ink && { "--mst-ox": px(ink.from) }) },
      { translate: "0 0", ...(ink && { "--mst-ox": px(ink.to) }) },
    ],
    {
      duration: timing.ms,
      delay: waitMs + timing.delayMs,
      easing: bezier(timing.easing),
      fill: "backwards",
    },
  );
  animation.id = GLIDE;
  return animation;
}

/**
 * status-text.css's band travels the phrase's width: keeps `--mst-width` and the period current,
 * and seeks the band so a new width neither jumps nor restarts it.
 */
function followWidth(root: HTMLElement, text: HTMLElement) {
  const style = getComputedStyle(root);
  const fontSize = Number.parseFloat(style.fontSize);
  if (!(fontSize > 0)) return () => {};
  // Pinned, as measureShimmer pins it: a sibling row leaving would otherwise jump the band.
  root.style.setProperty(
    "--matter-shimmer-phase",
    style.getPropertyValue("--matter-shimmer-phase").trim() || "0",
  );
  let last = 0;
  return observeResize(text, (entries) => {
    const entry = entries.at(-1);
    const width = entry?.borderBoxSize[0]?.inlineSize ?? entry?.contentRect.width ?? 0;
    if (width <= 0 || Math.abs(width - last) < 0.5) return;
    last = width;
    const band = root
      .getAnimations()
      .find(
        (animation) => animation instanceof CSSAnimation && animation.animationName === "mst-band",
      );
    const was = band?.effect?.getComputedTiming();
    root.style.setProperty("--mst-width", px(width));
    root.style.setProperty(
      "--matter-shimmer-time",
      `${matterShimmerSeconds(width, fontSize).toFixed(3)}s`,
    );
    if (!band || typeof was?.progress !== "number") return;
    // The band takes its new period from style; reading the style applies it.
    void getComputedStyle(root).animationDuration;
    const now = band.effect?.getComputedTiming();
    if (!now || now.duration === was.duration) return;
    // It moves at one speed, so the same time into its pass is the same place.
    const at = was.progress * Number(was.duration);
    band.currentTime = Number(now.delay) + (at < Number(now.duration) ? at : 0);
  });
}

/**
 * Drives one `MatterStatusText`: `root` holds `text`, which holds the phrase as plain text while
 * it rests. A new phrase is laid out as words only for as long as its change plays.
 */
function createController(root: HTMLElement, text: HTMLElement) {
  let shown = text.textContent ?? "";
  let target = shown;
  let runs: ReadonlyArray<Animation> | null = null;
  /** The phrase `runs` is changing to. */
  let playing = shown;
  let alive = true;
  let live = root.hasAttribute("data-mst-live");
  /** When the phrase on screen has had its time. */
  let heldUntil = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  hold();

  function hold() {
    heldUntil = live ? performance.now() + STATUS_TEXT_MOTION.holdMs : 0;
  }

  /** Plays the newest phrase once the one on screen has had its time; a final one at once. */
  function next() {
    clearTimeout(timer);
    if (!live && runs && playing !== target) settle(playing);
    if (runs || target === shown) return;
    const waitMs =
      live && !root.hasAttribute("data-animation-idle") ? heldUntil - performance.now() : 0;
    if (waitMs > 0) timer = setTimeout(() => request(controller), waitMs);
    else request(controller);
  }

  function settle(phrase: string) {
    if (runs) for (const animation of runs) animation.cancel();
    runs = null;
    shown = phrase;
    hold();
    root.removeAttribute("data-mst-run");
    root.style.removeProperty("min-width");
    text.textContent = phrase;
    text.setAttribute("data-mst-ink", "");
  }

  function play(phrase: string, animations: ReadonlyArray<Animation>) {
    runs = animations;
    playing = phrase;
    Promise.all(animations.map((animation) => animation.finished)).then(
      () => {
        if (runs !== animations) return;
        settle(phrase);
        next();
      },
      () => {},
    );
  }

  function change(phrase: string, reduced: boolean): Change {
    const glints = live;
    const scope = root.closest("[data-matter-status-scope]");
    const followers = scope ? [...scope.querySelectorAll("[data-matter-status-follow]")] : [];
    const pieces: Piece[] = [];
    let oldWords: ReadonlyArray<string> = [];
    let newWords: ReadonlyArray<string> = [];
    let parts: ReadonlyArray<StatusTextPart> = [];
    let oldText: Edges = { left: 0, right: 0 };
    let newText = oldText;
    let oldEdges: ReadonlyArray<Edges> = [];
    let oldCut = -1;
    let moved: number[] = [];

    function slot(part: StatusTextPart): Piece {
      const element = span("mst-slot", null, false);
      const nowText = statusTextPartText(newWords, part.newStart, part.newEnd);
      const wasText = statusTextPartText(oldWords, part.oldStart, part.oldEnd).trimEnd();
      const now = span("mst-now", nowText, true);
      element.append(now);
      const was = wasText ? overlay("mst-was", wasText, true) : undefined;
      if (was) element.append(was);
      if (glints && nowText && !reduced) element.append(overlay("mst-glint", nowText, false));
      return { part, element, now, ...(was && { was }), left: 0, right: 0 };
    }

    return {
      before() {
        // Right-to-left layout, like right-to-left or unspaced text, changes as one piece.
        const whole = reduced || getComputedStyle(root).direction === "rtl";
        oldWords = whole ? [shown] : statusTextWords(shown);
        newWords = whole ? [phrase] : statusTextWords(phrase);
        oldText = edgesOf(text);
        oldEdges = wordEdges(text.firstChild, oldWords, oldText.left);
        if (text.scrollWidth > text.clientWidth) {
          oldCut = Math.max(
            0,
            oldEdges.findIndex((word) => word.right > oldText.right + 0.5),
          );
        }
        moved = followers.map((element) => edgesOf(element).left);
      },
      build() {
        parts = planStatusTextChange(oldWords, newWords);
        const cut = oldCut < 0 ? -1 : parts.findIndex((part) => part.oldEnd > oldCut);
        if (cut >= 0) parts = mergeStatusTextTail(parts, cut);
        for (const part of parts) {
          if (part.kind === "changed") pieces.push(slot(part));
          else {
            const word = statusTextPartText(newWords, part.newStart, part.newEnd);
            pieces.push({ part, element: span("mst-w", word, true), left: 0, right: 0 });
          }
        }
        root.setAttribute("data-mst-run", reduced ? "fade" : "");
        text.removeAttribute("data-mst-ink");
        text.replaceChildren(...pieces.map((piece) => piece.element));
      },
      after() {
        newText = edgesOf(text);
        for (const piece of pieces) {
          const box = edgesOf(piece.element);
          const pad = piece.now ? 0 : PAD;
          piece.left = box.left + pad;
          piece.right = box.right - pad;
        }
        moved = followers.map((element, index) => edgesOf(element).left - moved[index]!);
      },
      run() {
        // The phrase runs past its column: everything from the first cut word on becomes one
        // part, the only one that ends in an ellipsis.
        const cut = pieces.findIndex(
          (piece) => piece.right > newText.right + 0.5 || piece.left < newText.left - 0.5,
        );
        if (cut >= 0) {
          const first = pieces[cut]!;
          let last = first;
          if (cut < pieces.length - 1 || !first.now) {
            last = slot(mergeStatusTextTail(parts, cut).at(-1)!);
            first.element.replaceWith(last.element);
            for (const piece of pieces.splice(cut, pieces.length - cut, last)) {
              piece.element.remove();
            }
          }
          last.left = Math.max(first.left, newText.left);
          last.right = newText.right;
          last.element.setAttribute("data-mst-cut", "");
        }

        const anchor =
          Math.abs(newText.right - oldText.right) < 0.5 &&
          Math.abs(newText.left - oldText.left) >= 0.5
            ? "end"
            : "start";
        // Anchored on its end, a shorter phrase would hand its room to whatever comes before it
        // at once, under words that are still leaving. It keeps the room until they have gone.
        const oldWidth = oldText.right - oldText.left;
        if (anchor === "end" && newText.right - newText.left < oldWidth - 0.5) {
          root.style.setProperty("min-width", px(oldWidth));
        }

        let from = Infinity;
        let to = -Infinity;
        for (const piece of pieces) {
          const { part, element, now, was } = piece;
          if (!now) continue;
          now.style.setProperty("--mst-ox", px(piece.left - PAD - newText.left));
          if (piece.right > piece.left) {
            from = Math.min(from, piece.left);
            to = Math.max(to, piece.right);
          }
          if (!was) continue;
          const left = oldEdges[part.oldStart]!.left;
          const right = Math.min(oldEdges[part.oldEnd - 1]!.right, oldText.right);
          element.style.setProperty("--mst-off", px(left - piece.left));
          was.style.setProperty("--mst-ox", px(left - PAD - oldText.left));
          if (oldCut >= 0 && part.oldEnd > oldCut) {
            was.setAttribute("data-mst-cut", "");
            was.style.setProperty("width", px(right - left));
          }
          from = Math.min(from, left);
          to = Math.max(to, right);
        }

        const animations: Animation[] = [];
        const { sweep, reducedFadeMs } = STATUS_TEXT_MOTION;
        const sweepMs = statusSweepMs(to - from);
        const waitMs = reduced || !glints ? 0 : statusTextStaggerMs(performance.now());
        for (const piece of pieces) {
          const { part, element, now, was } = piece;
          if (reduced) {
            const fade = { duration: reducedFadeMs, fill: "both" } as const;
            if (now) animations.push(now.animate({ opacity: [0, 1] }, fade));
            if (was) animations.push(was.animate({ opacity: [1, 0] }, fade));
          } else if (now) {
            animations.push(
              element.animate(
                {
                  "--mst-wipe": [
                    px(from - piece.left - sweep.leadPx),
                    px(to - piece.left + sweep.tailPx),
                  ],
                },
                {
                  duration: sweepMs,
                  delay: waitMs,
                  easing: bezier(sweep.easing),
                  fill: "both",
                },
              ),
            );
          } else {
            const old = oldEdges[part.oldStart]!.left;
            const ink = { from: old - PAD - oldText.left, to: piece.left - PAD - newText.left };
            element.style.setProperty("--mst-ox", px(ink.to));
            const moving = glide(element, piece.left - old, sweepMs, waitMs, anchor, ink);
            if (moving) animations.push(moving);
          }
        }
        if (!reduced) {
          followers.forEach((element, index) => {
            const moving = glide(element, moved[index]!, sweepMs, waitMs, "start");
            if (moving) animations.push(moving);
          });
        }
        play(phrase, animations);
      },
    };
  }

  const controller: Controller = {
    begin() {
      if (!alive || runs || target === shown) return null;
      const phrase = target;
      reducedMotion ??= window.matchMedia?.("(prefers-reduced-motion: reduce)") ?? null;
      const reduced = reducedMotion?.matches === true;
      // Off screen or in a hidden window nothing plays: the phrase is simply the new one.
      if (
        !root.isConnected ||
        typeof root.animate !== "function" ||
        (!reduced && root.hasAttribute("data-animation-idle"))
      ) {
        return { before() {}, build: () => settle(phrase), after() {}, run() {} };
      }
      return change(phrase, reduced);
    },
  };

  return {
    show(phrase: string, isLive: boolean) {
      if (!alive) return;
      live = isLive;
      target = phrase;
      next();
    },
    destroy() {
      clearTimeout(timer);
      waiting.delete(controller);
      if (runs || target !== shown) settle(target);
      alive = false;
    },
  };
}

/**
 * Starts driving a `MatterStatusText` root and returns its cleanup. `data-mst-band` on the root
 * opts into the glint that follows the phrase's width.
 */
export function attachMatterStatusText(root: HTMLElement) {
  const text = root.firstElementChild;
  if (!(text instanceof HTMLElement)) return () => {};
  const controller = createController(root, text);
  controllers.set(root, controller);
  const unfollow = root.hasAttribute("data-mst-band") ? followWidth(root, text) : undefined;
  return () => {
    unfollow?.();
    controller.destroy();
    controllers.delete(root);
  };
}

/** Changes the phrase an attached root shows: at once when it isn't `live`, else in its turn. */
export function showMatterStatusText(root: HTMLElement | null, text: string, live: boolean) {
  if (root) controllers.get(root)?.show(text, live);
}
