import { useLayoutEffect, useRef, type ReactNode } from "react";

import { observeResize } from "~/lib/observeResize";

const GLIDE_MS = 280;
const GLIDE_EASING = "cubic-bezier(0.2, 0, 0, 1)";

/**
 * Glides to fit its content instead of jumping: the limit band and live row appearing, folding,
 * opening, or gaining and losing lines. Content that is there when it mounts shows at once.
 */
export function MatterSmoothHeight(props: { readonly children: ReactNode }) {
  const outerRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- animates the DOM box when its content resizes
  useLayoutEffect(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!outer || !inner) return;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let settled = inner.offsetHeight;
    let glide: Animation | null = null;
    const stopObserving = observeResize(inner, () => {
      const next = inner.offsetHeight;
      if (next === settled) return;
      if (glide === null && inner.querySelector("[data-matter-height-self]") !== null) {
        settled = next;
        return;
      }
      const from = glide ? outer.getBoundingClientRect().height : settled;
      settled = next;
      glide?.cancel();
      glide = null;
      delete outer.dataset.gliding;
      if (reducedMotion.matches) return;
      outer.dataset.gliding = "";
      const animation = outer.animate([{ height: `${from}px` }, { height: `${next}px` }], {
        duration: GLIDE_MS,
        easing: GLIDE_EASING,
      });
      glide = animation;
      animation.onfinish = () => {
        if (glide !== animation) return;
        glide = null;
        delete outer.dataset.gliding;
      };
    });
    return () => {
      stopObserving();
      glide?.cancel();
    };
  }, []);

  return (
    <div ref={outerRef} data-matter-smooth-height="">
      <div ref={innerRef} data-matter-smooth-height-content="">
        {props.children}
      </div>
    </div>
  );
}
