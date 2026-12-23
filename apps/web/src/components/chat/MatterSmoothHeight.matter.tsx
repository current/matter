import { useLayoutEffect, useRef, type ReactNode } from "react";

import { observeResize } from "~/lib/observeResize";

const GLIDE_MS = 280;
const GLIDE_EASING = "cubic-bezier(0.2, 0, 0, 1)";
const SELF_SELECTOR = "[data-matter-height-self]";
const SCROLL_SELECTOR = "[data-matter-height-scroll]";

function outerHeightOf(element: Element): number {
  const style = getComputedStyle(element);
  return (
    element.getBoundingClientRect().height +
    (Number.parseFloat(style.marginTop) || 0) +
    (Number.parseFloat(style.marginBottom) || 0)
  );
}

function topLevelSelfElements(root: Element): Element[] {
  const list = new Set<Element>();
  for (const element of root.querySelectorAll(SELF_SELECTOR)) {
    const ancestor = element.parentElement?.closest(SELF_SELECTOR);
    // Rows moving in a capped scroller change the height only by what the scroller itself changes.
    if (!ancestor || !root.contains(ancestor))
      list.add(element.closest(SCROLL_SELECTOR) ?? element);
  }
  return [...list];
}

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
    let settled = inner.getBoundingClientRect().height;
    let glide: Animation | null = null;
    let glideFrom = 0;
    let glideTo = 0;
    const selfHeights = new Map<Element, number>();
    const syncSelf = () => {
      const current = new Set(topLevelSelfElements(inner));
      for (const element of current) {
        if (!selfHeights.has(element)) selfHeights.set(element, outerHeightOf(element));
      }
      // Drop elements that settled and cleared the attribute without absorbing same-commit resizes into settled.
      for (const element of selfHeights.keys()) {
        if (!current.has(element) && element.isConnected) selfHeights.delete(element);
      }
    };
    syncSelf();

    // Captures newly-exiting rows at their full height before their close animation shrinks them.
    const mutationObserver =
      typeof MutationObserver === "undefined" ? null : new MutationObserver(syncSelf);
    mutationObserver?.observe(inner, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-matter-height-self"],
    });

    const stopObserving = observeResize(inner, () => {
      const next = inner.getBoundingClientRect().height;
      const currentSelf = new Set(topLevelSelfElements(inner));
      let deltaSelf = 0;
      for (const [element, previous] of selfHeights) {
        if (currentSelf.has(element)) {
          const height = outerHeightOf(element);
          deltaSelf += height - previous;
          selfHeights.set(element, height);
        } else {
          // A scroller that left was folded away, which glides.
          if (!element.isConnected && element.matches(SCROLL_SELECTOR)) {
            selfHeights.delete(element);
            continue;
          }
          // Still connected means enter finished and dropped the attribute; disconnected means exit unmounted.
          const height = element.isConnected ? outerHeightOf(element) : 0;
          deltaSelf += height - previous;
          selfHeights.delete(element);
        }
      }
      for (const element of currentSelf) {
        if (!selfHeights.has(element)) {
          const height = outerHeightOf(element);
          deltaSelf += height;
          selfHeights.set(element, height);
        }
      }

      const deltaInner = next - settled;
      if (Math.abs(deltaInner) < 0.1) {
        settled = next;
        return;
      }
      const deltaNonSelf = deltaInner - deltaSelf;
      if (Math.abs(deltaNonSelf) < 0.5) {
        settled = next;
        // Shift any active fold/unfold glide in-place so self-animating rows never restart its timer.
        if (
          glide !== null &&
          glide.effect instanceof KeyframeEffect &&
          typeof glide.effect.setKeyframes === "function"
        ) {
          glideFrom += deltaSelf;
          glideTo += deltaSelf;
          glide.effect.setKeyframes([{ height: `${glideFrom}px` }, { height: `${glideTo}px` }]);
        }
        return;
      }

      const from = glide ? outer.getBoundingClientRect().height : settled;
      settled = next;
      glide?.cancel();
      glide = null;
      delete outer.dataset.gliding;
      if (reducedMotion.matches || typeof outer.animate !== "function") return;
      outer.dataset.gliding = "";
      glideFrom = from;
      glideTo = next;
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
      mutationObserver?.disconnect();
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
