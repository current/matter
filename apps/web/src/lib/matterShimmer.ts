import { liftMatterShimmer } from "./matterGlint";
import { observeResize } from "./observeResize";

// shimmer.css: the band travels the text plus a 4.6em glint and 7.7em rest.
const SPEED_EM_PER_S = 12.8;
const EXTRA_TRAVEL_EM = 12.3;

/** The glint's period for a label this wide. */
function matterShimmerSeconds(widthPx: number, fontSizePx: number) {
  return (widthPx / fontSizePx + EXTRA_TRAVEL_EM) / SPEED_EM_PER_S;
}

/**
 * Ref callback for a `data-matter-shimmer` element: sets its glint's period from its width, so
 * every label glints at one speed. Measured once (a new period mid-glint jumps the band), so text
 * that changes in place needs a new key. `observeVisibleAnimation` still starts the glint.
 */
export function measureShimmer(element: HTMLElement | null) {
  if (element === null) return;
  const style = getComputedStyle(element);
  const fontSize = Number.parseFloat(style.fontSize);
  if (!(fontSize > 0)) return;
  // Read before the lift adds its copies, which would have the page's styles worked out again.
  const phase = style.getPropertyValue("--matter-shimmer-phase").trim() || "0";
  liftMatterShimmer(element);
  element.style.setProperty("--matter-shimmer-phase", phase);
  const stop = observeResize(element, (entries) => {
    const entry = entries.at(-1);
    const width = entry?.borderBoxSize[0]?.inlineSize ?? entry?.contentRect.width ?? 0;
    if (width <= 0) return;
    element.style.setProperty("--matter-shimmer-time", `${matterShimmerSeconds(width, fontSize)}s`);
    stop();
  });
  return stop;
}
