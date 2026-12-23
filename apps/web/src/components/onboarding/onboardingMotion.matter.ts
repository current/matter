import type { BotSpring } from "@t3tools/client-runtime/matter/bot-landing";
import { flushSync } from "react-dom";

import { playSprings, type PlayedSprings } from "../chat/chatRowMotion";
import { prefersReducedMotion } from "../matterDesign/lib/designMotion";

/**
 * First run is one scene. What two steps share (the title, the cards, the mark, the step pill, the
 * preview's framing) travels on Matter's spring from where it is on screen, so a click midway or
 * going back turns it around with its speed. CSS sets every place first; only transform and
 * opacity move, and nothing stays on the page once a part arrives.
 */

const PACE = 1.15;
const FADE_OUT_MS = 90;
const FADE_IN_MS = 240;
const REDUCED_FADE_MS = 140;
/** A card a choice brings out starts this far up, tucked under the one above. */
const TUCK_PX = 20;
const EDGE_PX = 12;
/** Each block under the cards starts this much further down, so a step settles from the top. */
const TRAIL_PX = 8;
const EASE = "cubic-bezier(0.23, 1, 0.32, 1)";

/** The raised groups, and the segmented track that stands in for one on Look. */
const CARDS = ".mob-group, [data-welcome-agents], .mk-seg";

type Values = readonly number[];
type Frame = (offsets: Values) => Keyframe;
type Start = (now: number) => readonly BotSpring[];

interface Box {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

const px = (value: number) => `${value.toFixed(2)}px`;
const values = ({ x, y, w, h }: Box): Values => [x, y, w, h];

function boxOf(element: Element | null | undefined): Box | null {
  if (!element) return null;
  const { x, y, width: w, height: h } = element.getBoundingClientRect();
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}

/** Draws an element that rests in `rest` moved and sized away from it. */
const fromBox =
  (rest: Box): Frame =>
  ([x = 0, y = 0, w = 0, h = 0]) => ({
    transform: `translate(${px(x)}, ${px(y)}) scale(${(1 + w / rest.w).toFixed(4)}, ${(1 + h / rest.h).toFixed(4)})`,
  });

const shift = (y: number): Keyframe => ({ translate: `0 ${px(y)}` });

function place(element: HTMLElement, box: Box, within: Element) {
  const frame = within.getBoundingClientRect();
  element.style.cssText = `left:${px(box.x - frame.x)};top:${px(box.y - frame.y)};width:${px(box.w)};height:${px(box.h)}`;
}

const currentStep = (root: HTMLElement) =>
  root.querySelector<HTMLElement>(".mob-step[data-current]");

const cardsIn = (step: HTMLElement | null) => [
  ...(step?.querySelectorAll<HTMLElement>(CARDS) ?? []),
];

/** Scrolls a step just far enough to show the cards a choice brought out, and returns them. */
function showAdded(step: HTMLElement | null, known: readonly HTMLElement[]) {
  const added = cardsIn(step).filter((card) => !known.includes(card));
  const last = added.at(-1);
  if (step !== null && last !== undefined) {
    const hidden =
      last.getBoundingClientRect().bottom + EDGE_PX - step.getBoundingClientRect().bottom;
    if (hidden > 0) step.scrollTop += hidden;
  }
  return added;
}

/** Where everything shared rests, read with no motion running. */
function placesIn(root: HTMLElement) {
  const step = currentStep(root);
  const window = root.querySelector(".mob-window");
  const pose = window === null ? null : getComputedStyle(window);
  const [x = 0, y = 0] = pose === null ? [] : pose.translate.split(" ").map(Number.parseFloat);
  const welcomes = step?.dataset.step === "agents";
  return {
    step,
    title: boxOf(step?.querySelector("h1")),
    cards: cardsIn(step).map((element) => ({
      element,
      box: boxOf(element)!,
      raised: !element.matches(".mk-seg"),
    })),
    pill: boxOf(root.querySelector(".mob-pill")),
    welcomes,
    mark: boxOf(root.querySelector(welcomes ? ".mob-mark" : ".mob-window .mfs-logo")),
    // Scale in thousandths, so it springs on the same terms as the pixels beside it.
    camera: pose === null ? null : [x, y, Number.parseFloat(pose.scale) * 1000],
  };
}

export class OnboardingScene {
  #root: HTMLElement | null = null;
  #travels = new Map<string, { readonly target: Values; readonly played: PlayedSprings }>();

  readonly attach = (root: HTMLElement | null) => {
    this.#root = root;
  };

  /** Applies a change of step, or one inside a step, and carries the shared parts across it. */
  change(apply: () => void) {
    const root = this.#root;
    if (root === null) return apply();
    if (prefersReducedMotion()) {
      const from = currentStep(root);
      const cards = cardsIn(from);
      apply();
      const step = currentStep(root);
      let fading: (Element | null)[] = [step, root.querySelector(".mob-window")];
      if (step === from) {
        const added = showAdded(step, cards);
        const removed = cards.some((card) => !card.isConnected);
        fading = added.length > 0 || removed ? added : [step];
      }
      for (const element of fading) {
        element?.animate({ opacity: [0, 1] }, { duration: REDUCED_FADE_MS });
      }
      return;
    }

    const shown = new Map(
      [...root.querySelectorAll<HTMLElement>(".mob-step")].map((step) => {
        const { visibility, opacity } = getComputedStyle(step);
        return [step, visibility === "visible" ? Number(opacity) : 0];
      }),
    );
    const was = this.#travels;
    this.#travels = new Map();
    for (const { played } of was.values()) played.animation.cancel();
    const before = placesIn(root);
    apply();
    if (currentStep(root) === before.step) {
      const known = before.cards.map((card) => card.element);
      showAdded(before.step, known);
    }
    const after = placesIn(root);
    const { step } = after;
    if (step === null) return;
    const changesStep = step !== before.step;
    if (changesStep) crossFade(shown, step);

    /** Sends a part to its place from `source`, or on from the way it was already going. */
    const travel = (
      key: string,
      element: Element,
      target: Values,
      source: Values,
      frame: Frame,
      onArrive?: () => void,
      earlier = was.get(key),
    ): Start | null => {
      const start: Start = (now) => {
        const live = earlier?.played.at(now);
        return target.map((rest, index) =>
          earlier === undefined || live === undefined
            ? { x: source[index]! - rest, v: 0 }
            : { x: live[index]!.x + earlier.target[index]! - rest, v: live[index]!.v },
        );
      };
      if (start(performance.now()).every(({ x }) => Math.abs(x) < 0.4)) return null;
      const travels = this.#travels;
      const played = playSprings(element, start, frame, { speed: PACE });
      travels.set(key, { target, played });
      played.animation.addEventListener("finish", () => {
        travels.delete(key);
        onArrive?.();
      });
      return start;
    };

    const { camera, pill, mark, title, cards } = after;
    if (camera !== null && before.camera !== null) {
      const [x, y, scale] = camera as [number, number, number];
      const window = root.querySelector(".mob-window")!;
      travel("camera", window, camera, before.camera, ([dx = 0, dy = 0, ds = 0]) => ({
        translate: `${px(x + dx)} ${px(y + dy)}`,
        scale: ((scale + ds) / 1000).toFixed(4),
      }));
    }
    if (pill !== null && before.pill !== null) {
      const element = root.querySelector(".mob-pill")!;
      travel("pill", element, values(pill), values(before.pill), fromBox(pill));
    }

    // The mark leaves the welcome headline for the preview's own title, and comes back.
    delete root.dataset.mobMark;
    const flyer = root.querySelector<HTMLElement>(".mob-flyer");
    const leavesHome = before.welcomes !== after.welcomes || was.has("mark");
    if (flyer !== null && mark !== null && before.mark !== null && leavesHome) {
      place(flyer, mark, root);
      const land = () => delete root.dataset.mobMark;
      if (travel("mark", flyer, values(mark), values(before.mark), fromBox(mark), land) !== null) {
        root.dataset.mobMark = after.welcomes ? "home" : "out";
      }
    }

    const ride = (element: Element, start: Start, frame: Frame) =>
      playSprings(element, start, frame, { speed: PACE });
    if (title !== null && before.title !== null) {
      const [headline, ...rest] = step.querySelectorAll("h1, .mob-lead, .mob-headline-action");
      const frame: Frame = ([y = 0]) => shift(y);
      const start = travel("title", headline!, [title.y], [before.title.y], frame);
      if (start !== null) for (const element of rest) ride(element, start, frame);
    }

    const plates = root.querySelector(".mob-plates")!;
    plates.replaceChildren();
    for (const element of root.querySelectorAll<HTMLElement>("[data-mob-flying]")) {
      delete element.dataset.mobFlying;
    }
    if (!changesStep) {
      for (const { element, box } of before.cards) {
        if (!element.isConnected) putAway(element, box, plates);
      }
    }
    const cardsBefore = [...was.keys()].filter((key) => key.startsWith("card")).length;
    // How far the step scrolled to show a new card, which starts from under its neighbour as it was.
    const scrolled = (before.cards[0]?.box.y ?? 0) - (cards[0]?.box.y ?? 0);
    let last: Start | null = null;
    for (const [index, card] of cards.entries()) {
      // One card opens into several, and several gather into one.
      const comesOut = !changesStep && index >= before.cards.length;
      const source = comesOut
        ? { ...card, box: { ...card.box, y: card.box.y + scrolled - TUCK_PX } }
        : (before.cards[Math.min(index, before.cards.length - 1)] ?? card);
      const plate = document.createElement("i");
      plates.append(plate);
      place(plate, card.box, plates);
      const land = () => {
        plate.remove();
        delete card.element.dataset.mobFlying;
      };
      last = travel(
        `card${index}`,
        plate,
        values(card.box),
        values(source.box),
        fromBox(card.box),
        land,
        comesOut ? undefined : was.get(`card${Math.min(index, Math.max(0, cardsBefore - 1))}`),
      );
      if (last === null) {
        plate.remove();
        continue;
      }
      if (card.raised) card.element.dataset.mobFlying = "";
      if (comesOut || card.raised !== source.raised) {
        plate.animate(
          { opacity: card.raised ? [0, 1] : [1, 0] },
          { duration: FADE_IN_MS, easing: EASE, fill: "forwards" },
        );
      }
      const field = card.element.closest(".mob-field") ?? card.element;
      ride(field, last, ([, y = 0]) => shift(y));
      if (comesOut || (!changesStep && source.box.h !== card.box.h)) {
        for (const child of card.element.children) {
          child.animate({ opacity: [0, 1] }, { duration: FADE_IN_MS, easing: EASE });
        }
      }
    }
    const below = [...step.querySelectorAll(".mob-note, .mob-field")].filter(
      (element) => element.querySelector(".mk-seg") === null,
    );
    for (const [index, element] of below.entries()) {
      const trail = changesStep && shown.get(step) === 0 ? (index + 1) * TRAIL_PX : 0;
      const start = last;
      ride(
        element,
        (now) => {
          const [, y, , h] = start?.(now) ?? [];
          return [{ x: (y?.x ?? 0) + (h?.x ?? 0) + trail, v: (y?.v ?? 0) + (h?.v ?? 0) }];
        },
        ([y = 0]) => shift(y),
      );
    }
  }
}

/** Fades out what a choice took off the page, from where it was. */
function putAway(card: HTMLElement, box: Box, plates: Element) {
  const copy = card.cloneNode(true) as HTMLElement;
  copy.inert = true;
  delete copy.dataset.mobFlying;
  plates.append(copy);
  place(copy, box, plates);
  const fade = copy.animate(
    { opacity: [1, 0] },
    { duration: FADE_OUT_MS * 1.5, easing: "ease-out" },
  );
  fade.addEventListener("finish", () => copy.remove());
}

function crossFade(shown: ReadonlyMap<HTMLElement, number>, current: HTMLElement) {
  for (const [step, opacity] of shown) {
    // The steps' own fades, not what moves inside them.
    for (const animation of step.getAnimations()) animation.cancel();
    if (step === current) {
      const delay = opacity > 0 ? 0 : FADE_OUT_MS - 10;
      step.animate(
        { opacity: [opacity, 1] },
        { duration: FADE_IN_MS, delay, fill: "backwards", easing: EASE },
      );
    } else if (opacity > 0) {
      step.animate(
        { opacity: [opacity, 0], visibility: ["visible", "visible"] },
        { duration: FADE_OUT_MS },
      );
    }
  }
}

let blend: ViewTransition | null = null;

/**
 * Cross-fades the whole window into a new theme or typeface, with the picked tile's ring gliding to
 * it. The page under the fade is live and takes clicks; the next pick cuts the fade short.
 */
export function changeLook(tiles: Element | null, pick: () => void) {
  const apply = () => glideRing(tiles, () => flushSync(pick));
  if (prefersReducedMotion() || !("startViewTransition" in document)) return apply();
  const root = document.documentElement;
  root.dataset.mobBlend = "";
  const current = document.startViewTransition(apply);
  blend = current;
  void current.finished.finally(() => {
    if (blend === current) delete root.dataset.mobBlend;
  });
}

function glideRing(tiles: Element | null, pick: () => void) {
  const from = boxOf(tiles?.querySelector(".mob-ring"));
  pick();
  const ring = tiles?.querySelector("[data-checked] > .mob-ring");
  const to = boxOf(ring);
  if (!ring || from === null || to === null || prefersReducedMotion()) return;
  playSprings(
    ring,
    () => [
      { x: from.x - to.x, v: 0 },
      { x: from.y - to.y, v: 0 },
    ],
    ([x = 0, y = 0]) => ({ translate: `${px(x)} ${px(y)}` }),
    { speed: 1.6 },
  );
}

const OPEN_FADE = { duration: 200, easing: "ease-out", fill: "both" } as const;
/** Words behind the app's frame, which can be see-through. Its card covers the rest. */
const FRAME_WORDS =
  ".mob-column, .mob-lights, .mob-sidebar :is(.mts-brand, .mts-ni, .mob-bots, .mob-rows), .mob-page-title, .mob-island";
/** The app starts showing by now even if its page hasn't reported in, so the opening ends within a second. */
const OPEN_LIMIT_MS = 650;

/**
 * Turns the preview into the app. The page stays behind as an inert copy whose window grows to fill
 * the screen, while the real app grows in the same frame and fades in over it. It resolves once the
 * growth is on screen, and the call it gives says the app has its page. The app takes input
 * throughout.
 */
export async function openFromPreview(): Promise<() => void> {
  // Leaving first run mounts a new shell, so what moves is the root around it.
  const app = document.getElementById("root");
  const shell = app?.querySelector<HTMLElement>('[data-slot="sidebar-wrapper"]');
  if (!app || !shell || app.dataset.mobOpening !== undefined) return () => {};
  const copy = shell.cloneNode(true) as HTMLElement;
  copy.inert = true;
  copy.setAttribute("aria-hidden", "true");
  copy.dataset.mobLeaving = "";
  const from = boxOf(shell.querySelector(".mob-window"));
  const scrolled = shell.querySelector(".mob-step[data-current]")?.scrollTop ?? 0;
  document.body.append(copy);
  copy.querySelector(".mob-step[data-current]")?.scrollTo({ top: scrolled });
  app.dataset.mobOpening = "";

  let shown = false;
  const reveal = async (growth: Promise<unknown>) => {
    if (shown) return;
    shown = true;
    app.dataset.mobOpening = "shown";
    // The still stays solid behind the app, so only the words change over and nothing dims.
    const fades = [app.animate({ opacity: [0, 1] }, OPEN_FADE)];
    for (const words of copy.querySelectorAll(FRAME_WORDS)) {
      fades.push(words.animate({ opacity: 0 }, OPEN_FADE));
    }
    await Promise.allSettled([growth, ...fades.map((fade) => fade.finished)]);
    // Two see-through frames are denser than one, so the copy fades from under the app.
    await copy.animate({ opacity: 0 }, { ...OPEN_FADE, duration: 100 }).finished.catch(() => {});
    copy.remove();
    for (const animation of app.getAnimations()) animation.cancel();
    delete app.dataset.mobOpening;
  };

  const full = boxOf(app)!;
  const preview = copy.querySelector<HTMLElement>(".mob-window");
  let growth: Promise<unknown> = Promise.resolve();
  if (from !== null && preview !== null && !prefersReducedMotion()) {
    const start = () => [
      { x: from.x - full.x, v: 0 },
      { x: from.y - full.y, v: 0 },
      { x: from.w - full.w, v: 0 },
      { x: from.h - full.h, v: 0 },
    ];
    const rest = { w: preview.offsetWidth, h: preview.offsetHeight };
    const stage = boxOf(copy.querySelector(".mob-screen"))!;
    const grown = playSprings(
      preview,
      start,
      ([x = 0, y = 0, w = 0, h = 0]) => ({
        translate: `${px(x + full.x - stage.x)} ${px(y + full.y - stage.y)}`,
        scale: `${((full.w + w) / rest.w).toFixed(4)} ${((full.h + h) / rest.h).toFixed(4)}`,
      }),
      { speed: PACE },
    );
    // Holds the copy full size while the app's page is still on its way.
    grown.animation.effect?.updateTiming({ fill: "both" });
    playSprings(app, start, fromBox(full), { speed: PACE });
    copy
      .querySelector(".mob-column")
      ?.animate({ opacity: [1, 0] }, { duration: 160, fill: "forwards" });
    growth = grown.animation.finished;
  }
  setTimeout(() => void reveal(growth), OPEN_LIMIT_MS);
  // Mounting the app holds the main thread, so the growth gets on screen first and runs through it.
  await painted();
  return () => void painted().then(() => reveal(growth));
}

/** After the next frame is on screen. A hidden window draws none, so it also gives up waiting. */
const painted = () =>
  new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    setTimeout(resolve, 100);
  });
