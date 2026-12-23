import {
  insideFrame,
  playSprings,
  springFrom,
  type PlayedSprings,
} from "~/components/chat/chatRowMotion";
import { observeResize } from "~/lib/observeResize";

/** The composer's height without the shelf rows, whose own glide already carries the orb. */
function steppedHeight(composer: Element): number {
  const shelf = composer.querySelector("[data-matter-smooth-height]");
  return composer.getBoundingClientRect().height - (shelf?.getBoundingClientRect().height ?? 0);
}

/**
 * The composer takes a question card, or drops it, in one step. The orb standing on it glides to
 * its new place instead: only `orb` is drawn elsewhere on the way, so its room, and with it the
 * chat, is where it will rest from the first frame.
 */
export function glideOnComposer(orb: Element, composer: Element): () => void {
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  let height = steppedHeight(composer);
  let glide: PlayedSprings | undefined;
  const glideBy = (by: number) => {
    const was = glide?.animation.playState === "running" ? glide : undefined;
    glide?.animation.cancel();
    glide = reducedMotion.matches
      ? undefined
      : playSprings(
          orb,
          (now) => [springFrom(was?.at(now)[0], by)],
          ([y = 0]) => ({ translate: `0 ${y.toFixed(2)}px` }),
        );
  };
  const stop = observeResize(composer, () => {
    const by = steppedHeight(composer) - height;
    if (Math.abs(by) < 1) return;
    height += by;
    insideFrame(() => glideBy(by));
  });
  return () => {
    stop();
    glide?.animation.cancel();
  };
}
