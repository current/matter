import type { AnimationEvent, TransitionEvent } from "react";

import { attachPresenceMotion, type MatterPresencePhase } from "../../../lib/matterPresence";

const previousPresencePhase = new WeakMap<Element, MatterPresencePhase>();

/**
 * Ref helper for sidebar presence rows whose content fades and pops via CSS transitions.
 * Marks `exit` → `enter` reversals with `data-presence-reversed` before style resolution so
 * entering transitions drop their fresh-enter delay and reverse immediately without a hold.
 */
export function attachSidebarRowMotion(
  element: HTMLElement | null,
  phase: MatterPresencePhase | undefined,
  openName: string,
  closeName: string,
  onPresenceEnd?: (phase: "enter" | "exit") => void,
  options?: {
    readonly endName?: string;
    readonly activeSpan?: number;
  },
): (() => void) | undefined {
  if (element === null) return undefined;
  const previous = previousPresencePhase.get(element);
  previousPresencePhase.delete(element);

  if (phase === "enter") {
    if (previous === "exit") element.dataset.presenceReversed = "";
    else if (previous !== "enter") delete element.dataset.presenceReversed;
  } else {
    delete element.dataset.presenceReversed;
  }

  const stopMotion = attachPresenceMotion(
    element,
    phase === "enter" ? "open" : phase === "exit" ? "close" : null,
    phase === "enter" ? openName : closeName,
    phase === "enter" || phase === "exit" ? () => onPresenceEnd?.(phase) : undefined,
    options,
  );
  if (phase !== "enter" && phase !== "exit") return stopMotion;
  return () => {
    // Mark before React mutates attributes so any child ref that flushes style before this ref
    // runs still sees the reversal and starts the entering transition with 0ms delay.
    if (phase === "exit") element.dataset.presenceReversed = "";
    previousPresencePhase.set(element, phase);
    stopMotion?.();
  };
}

const PRESENCE_TRANSITION_PROPS = new Set(["opacity", "scale"]);

function hasPresenceTransition(element: Element): boolean {
  return element
    .getAnimations()
    .some(
      (animation) =>
        animation instanceof CSSTransition &&
        PRESENCE_TRANSITION_PROPS.has(animation.transitionProperty),
    );
}

/**
 * For transition-only presence marks (`mcb-pop`, `mcb-st-item`): settles immediately when no
 * opacity/scale transition is running (reduced motion, tests without stylesheets, hidden host).
 */
export function endWithoutPresenceTransition(
  element: Element | null,
  phase: MatterPresencePhase | undefined,
  done?: () => void,
) {
  if (element === null || done === undefined) return;
  if (phase !== "enter" && phase !== "exit") return;
  // Asking lays the page out, so wait until this commit is done with its own changes.
  queueMicrotask(() => {
    if (!hasPresenceTransition(element)) done();
  });
}

/**
 * Settles on transitionend and transitioncancel alike: hiding the sidebar (Settings, a narrow
 * window) cancels a running transition and never ends it.
 */
export function onPresenceTransitionEnd(
  event: TransitionEvent<Element>,
  phase: MatterPresencePhase | undefined,
  done?: () => void,
) {
  if (done === undefined || (phase !== "enter" && phase !== "exit")) return;
  if (event.target !== event.currentTarget) return;
  // React hands transitioncancel over as a plain event, without propertyName.
  if (!PRESENCE_TRANSITION_PROPS.has(event.nativeEvent.propertyName)) return;
  if (!hasPresenceTransition(event.currentTarget)) done();
}

/** Finishes a nested Timeline row's presence once its own open or close animation ends. */
export function onTimelineSubRowAnimationEnd(
  event: AnimationEvent<HTMLLIElement>,
  phase: MatterPresencePhase | undefined,
  onPresenceEnd?: (phase: "enter" | "exit") => void,
): void {
  if (event.target !== event.currentTarget) return;
  if (phase === "exit" && event.animationName === "mts-sub-close") onPresenceEnd?.("exit");
  else if (phase === "enter" && event.animationName === "mts-sub-open") onPresenceEnd?.("enter");
}
