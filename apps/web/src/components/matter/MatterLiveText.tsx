/* oxlint-disable shadcn/no-unknown-classes -- the `matter-live*` classes come from matter/shimmer.css, which loads outside Tailwind. */
import { type AnimationEvent, type HTMLAttributes, useState } from "react";

import { endWithoutAnimation } from "../../lib/matterPresence";
import { measureShimmer } from "../../lib/matterShimmer";
import { observeVisibleAnimation } from "../../lib/visibleAnimation";

/**
 * Live text that changes in place (a step, a phase, a status word): the old text lifts away, the
 * new one rises in, and while `live` it glints (shimmer.css). Text that changes while a swap runs
 * waits for it, then the newest text swaps in. The first text shows without motion.
 */
export function MatterLiveText({
  text,
  live = false,
  hold = false,
  className,
  ...rest
}: Omit<HTMLAttributes<HTMLSpanElement>, "children"> & {
  readonly text: string;
  readonly live?: boolean;
  /** While a row leaves: keep what is shown, since its item can briefly be an older one. */
  readonly hold?: boolean;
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
  const settle = (event: AnimationEvent<HTMLSpanElement>) => {
    if (event.animationName === "matter-live-in") setSwapping(false);
  };
  return (
    // The observer sits on the wrapper: the element it observes loses its own animations while
    // off screen, which would cut an entrance and restart the glint.
    <span
      {...rest}
      ref={live ? observeVisibleAnimation : undefined}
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
