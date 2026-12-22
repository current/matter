/* oxlint-disable shadcn/no-unknown-classes -- the `matter-live*` classes come from matter/shimmer.css, which loads outside Tailwind. */
import { type AnimationEvent, type HTMLAttributes, useLayoutEffect, useRef, useState } from "react";

import { endWithoutAnimation } from "../../lib/matterPresence";
import { measureShimmer } from "../../lib/matterShimmer";
import { observeVisibleAnimation } from "../../lib/visibleAnimation";

const GLIDE = "matter-live-glide";

/**
 * Live text that changes in place (a step, a phase, a status word): the old text lifts away, the
 * new one rises in, and while `live` it glints (shimmer.css). Text that changes while a swap runs
 * waits for it, then the newest text swaps in. The first text shows without motion.
 */
export function MatterLiveText({
  text,
  live = false,
  hold = false,
  glide = false,
  className,
  ...rest
}: Omit<HTMLAttributes<HTMLSpanElement>, "children"> & {
  readonly text: string;
  readonly live?: boolean;
  /** While a row leaves: keep what is shown, since its item can briefly be an older one. */
  readonly hold?: boolean;
  /** The width glides from the old text's to the new one's, for text on a surface it sizes. Not with `live`. */
  readonly glide?: boolean;
}) {
  const [shown, setShown] = useState(text);
  const [leaving, setLeaving] = useState<string | null>(null);
  const [swaps, setSwaps] = useState(0);
  const [swapping, setSwapping] = useState(false);
  if (text !== shown && !swapping && !hold) {
    setLeaving(shown);
    setShown(text);
    setSwaps(swaps + 1);
    setSwapping(true);
  }
  const root = useRef<HTMLSpanElement>(null);
  const settled = useRef({ text: shown, width: 0 });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the new text's width is only known once it is laid out, and the glide must start before it paints
  useLayoutEffect(() => {
    const element = root.current;
    if (!glide || element === null) return;
    // A glide still running is cut where it stands, and the next one leaves from there.
    const running = element.getAnimations().find((animation) => animation.id === GLIDE);
    const from = running
      ? Number.parseFloat(getComputedStyle(element).width)
      : settled.current.width;
    running?.cancel();
    const to = Number.parseFloat(getComputedStyle(element).width);
    settled.current = { text: shown, width: to };
    if (!(from > 0 && to > 0) || Math.abs(from - to) < 0.5) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    element.animate([{ width: `${from}px` }, { width: `${to}px` }], {
      id: GLIDE,
      duration: 200,
      // A longer text lifts away whole before the box closes over it (matter-live-out, 110ms).
      delay: to < from ? 110 : 0,
      fill: "backwards",
      easing: "cubic-bezier(0.32, 0.72, 0, 1)",
    });
  }, [glide, shown]);
  const settle = (event: AnimationEvent<HTMLSpanElement>) => {
    if (event.animationName === "matter-live-in") setSwapping(false);
  };
  return (
    // The observer sits on the wrapper: the element it observes loses its own animations while
    // off screen, which would cut an entrance and restart the glint.
    <span
      {...rest}
      ref={live ? observeVisibleAnimation : root}
      data-glide={glide || undefined}
      className={className === undefined ? "matter-live" : `matter-live ${className}`}
    >
      {leaving !== null ? (
        <span
          key={`out:${swaps}`}
          ref={(element) => endWithoutAnimation(element, "matter-live-out", () => setLeaving(null))}
          className="matter-live-out"
          aria-hidden
          onAnimationEnd={() => setLeaving(null)}
        >
          {leaving}
        </span>
      ) : null}
      <span
        key={`in:${swaps}`}
        ref={(element) => {
          if (swapping) endWithoutAnimation(element, "matter-live-in", () => setSwapping(false));
          return live ? measureShimmer(element) : undefined;
        }}
        className={swaps > 0 ? "matter-live-in" : undefined}
        data-matter-shimmer={live || undefined}
        onAnimationEnd={settle}
      >
        {shown}
      </span>
    </span>
  );
}
