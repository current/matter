import { observeResize } from "./observeResize";
import { observeVisibleAnimation } from "./visibleAnimation";

// shimmer.css: the band travels the text plus 11.8em at a constant 12.8em/s, stepped at 60 fps.
const SPEED_EM_PER_S = 12.8;
const EXTRA_TRAVEL_EM = 11.8;
const FPS = 60;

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
  element.style.setProperty(
    "--matter-shimmer-phase",
    style.getPropertyValue("--matter-shimmer-phase").trim() || "0",
  );
  const stop = observeResize(element, (entries) => {
    const entry = entries.at(-1);
    const width = entry?.borderBoxSize[0]?.inlineSize ?? entry?.contentRect.width ?? 0;
    if (width <= 0) return;
    const frames = Math.max(
      1,
      Math.round(((width / fontSize + EXTRA_TRAVEL_EM) / SPEED_EM_PER_S) * FPS),
    );
    element.style.setProperty("--matter-shimmer-time", `${frames / FPS}s`);
    element.style.setProperty("--matter-shimmer-steps", String(frames));
    stop();
  });
  return stop;
}

/** `measureShimmer` and `observeVisibleAnimation` on the same element. */
export function observeShimmer(element: HTMLElement | null) {
  const stopMeasuring = measureShimmer(element);
  const stopObserving = observeVisibleAnimation(element);
  return () => {
    stopMeasuring?.();
    stopObserving?.();
  };
}
