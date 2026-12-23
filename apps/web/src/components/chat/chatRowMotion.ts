import {
  botSpringAt,
  BOT_SPRING_MS,
  type BotSpring,
} from "@t3tools/client-runtime/matter/bot-landing";

const STEPS = 48;

/** Springs on their way to rest, readable at any time: `at` is what the screen shows then. */
export interface PlayedSprings {
  readonly at: (now: number) => readonly BotSpring[];
  readonly animation: Animation;
}

let framing = false;

/** Runs layout work the browser does inside a frame, after its animation frame callbacks. */
export function insideFrame(run: () => void) {
  framing = true;
  try {
    run();
  } finally {
    framing = false;
  }
}

/**
 * Plays springs to rest. The page can be busy for several frames before it paints this, while
 * the compositor keeps drawing the old motion, so the start is read again as that frame begins.
 */
export function playSprings(
  element: Element,
  from: (now: number) => readonly BotSpring[],
  frame: (left: readonly number[]) => Keyframe,
): PlayedSprings {
  let start = performance.now();
  let springs = from(start);
  // Linear between points 10 ms apart.
  const keyframes = () =>
    Array.from({ length: STEPS + 1 }, (_, step) =>
      frame(
        springs.map((spring) =>
          step === STEPS ? 0 : botSpringAt(spring, (step / STEPS) * BOT_SPRING_MS).x,
        ),
      ),
    );
  const effect = new KeyframeEffect(element, keyframes(), {
    duration: BOT_SPRING_MS,
    fill: "backwards",
  });
  const animation = new Animation(effect);
  animation.play();
  animation.startTime = start;
  if (!framing) {
    requestAnimationFrame(() => {
      start = performance.now();
      springs = from(start);
      if (animation.playState === "idle") return;
      effect.setKeyframes(keyframes());
      animation.startTime = start;
    });
  }
  return {
    animation,
    at: (now) => springs.map((spring) => botSpringAt(spring, now - start)),
  };
}

/** `was` as of a moment, moved `by` further from its place. */
export function springFrom(was: BotSpring | undefined, by: number): BotSpring {
  return { x: (was?.x ?? 0) + by, v: was?.v ?? 0 };
}

/**
 * Rows gliding to a place the list has already put them in. Only the compositor's `translate`
 * moves, and the scroll controller reads places through `rowMotionOffset`, so a row on its way
 * never looks like content that shifted.
 */
const motions = new Map<Element, PlayedSprings>();

export const rowMotion = (cell: Element) => motions.get(cell);

export function stopRow(cell: Element) {
  const motion = motions.get(cell);
  motions.delete(cell);
  motion?.animation.cancel();
}

/** Glides a row the list just put `by` px away, on from the motion it had. */
export function moveRow(cell: Element, by: number, was?: PlayedSprings) {
  stopRow(cell);
  const motion = playSprings(
    cell,
    (now) => [springFrom(was?.at(now)[0], by)],
    ([y = 0]) => ({ translate: `0 ${y.toFixed(2)}px` }),
  );
  motions.set(cell, motion);
  motion.animation.addEventListener("finish", () => {
    if (motions.get(cell) === motion) motions.delete(cell);
  });
}

/** How far from its place in the list an element is drawn right now. */
export function rowMotionOffset(element: Element | null): number {
  if (motions.size === 0 || !element) return 0;
  for (const cell of motions.keys()) {
    if (cell.contains(element)) {
      return Number.parseFloat(getComputedStyle(cell).translate.split(" ")[1] ?? "") || 0;
    }
  }
  return 0;
}
