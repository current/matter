import { readHtmlRenderContentHeight } from "@t3tools/shared/htmlRender";

import { isElementOfAnyWindow } from "../../lib/ownerWindow";
import { isInSideChatPane } from "../../lib/sideChatPane";
import {
  eventPathContainsSelector,
  TYPE_TO_FOCUS_EDITABLE_SELECTOR,
  TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR,
} from "./composerFocusRedirect";
import { registerCommands } from "../../shortcuts/dispatcher";
import { isTimelineScrollTarget } from "./timelineScrollTarget";

const UP_KEYS = new Set(["PageUp", "Home", "ArrowUp"]);
const SPACE_ACTIVATED_SELECTOR = [
  "button",
  "summary",
  "audio[controls]",
  "video[controls]",
  '[role="application"]',
  '[role="button"]',
  '[role="checkbox"]',
  '[role="menuitem"]',
  '[role="option"]',
  '[role="radio"]',
  '[role="switch"]',
  '[role="tab"]',
].join(",");
// Wide enough for an overlay scrollbar, which takes no layout space.
const SCROLLBAR_HIT_PX = 16;

/**
 * Gestures that mean "I'm reading here" before the browser has moved anything. Whatever moves
 * the scroller without one of these (momentum, autoscroll, a chained iframe) is read from the
 * scroll itself.
 */
export function listenForChatScrollInput(
  scroller: HTMLElement,
  on: {
    /** An upward scroll, a drag or a touch scroll began. */
    readonly release: () => void;
    /** Any gesture that should stop an animation in its tracks. */
    readonly gesture: () => void;
    readonly end: () => void;
    readonly toggle: (header: HTMLElement) => void;
  },
): () => void {
  const doc = scroller.ownerDocument;
  const view = doc.defaultView ?? window;
  const controller = new AbortController();
  const passive = { passive: true, signal: controller.signal } as const;

  scroller.addEventListener(
    "wheel",
    (event) => {
      if (event.ctrlKey || !isTimelineScrollTarget(event.target, scroller, event.deltaY, event)) {
        return;
      }
      on.gesture();
      if (event.deltaY < 0) on.release();
    },
    passive,
  );
  // A touch keeps scrolling whatever it started on, so its first move decides for the rest.
  let touch: { readonly x: number; readonly y: number; scrolls: boolean | null } | null = null;
  scroller.addEventListener(
    "touchstart",
    (event) => {
      const [finger] = event.touches;
      touch =
        finger && event.touches.length === 1
          ? { x: finger.clientX, y: finger.clientY, scrolls: null }
          : null;
    },
    passive,
  );
  scroller.addEventListener(
    "touchmove",
    (event) => {
      const [finger] = event.touches;
      if (!touch || !finger) return;
      const deltaX = touch.x - finger.clientX;
      const deltaY = touch.y - finger.clientY;
      if (deltaX === 0 && deltaY === 0) return;
      touch.scrolls ??= isTimelineScrollTarget(event.target, scroller, deltaY, {
        deltaX,
        shiftKey: false,
      });
      if (!touch.scrolls) return;
      on.gesture();
      on.release();
    },
    passive,
  );
  scroller.addEventListener(
    "pointerdown",
    (event) => {
      if (
        event.target === scroller &&
        scroller.getBoundingClientRect().right - event.clientX <=
          Math.max(SCROLLBAR_HIT_PX, scroller.offsetWidth - scroller.clientWidth)
      ) {
        on.gesture();
        on.release();
      }
    },
    passive,
  );
  scroller.addEventListener(
    "click",
    (event) => {
      if (!isElementOfAnyWindow(event.target)) return;
      const header = event.target.closest<HTMLElement>("[aria-expanded], summary");
      if (header && scroller.contains(header) && !header.hasAttribute("aria-haspopup")) {
        on.toggle(header);
      }
    },
    { capture: true, signal: controller.signal },
  );
  const frameHeights = new WeakMap<HTMLIFrameElement, number>();
  // Runs before the frame's own listener resizes its row, so an accordion opened inside a
  // rendered page stays under the pointer.
  view.addEventListener(
    "message",
    (event) => {
      const height = readHtmlRenderContentHeight(event.data);
      if (height === undefined) return;
      const target = [...scroller.querySelectorAll("iframe")].find(
        (candidate) => candidate.contentWindow === event.source,
      );
      if (!target) return;
      const previous = frameHeights.get(target);
      frameHeights.set(target, height);
      if (previous !== undefined && previous !== height && doc.activeElement === target) {
        on.toggle(target);
      }
    },
    { capture: true, signal: controller.signal },
  );
  // Clicking message text leaves focus on body, so its scroll keys belong to the main chat.
  const unregister = registerCommands(
    {},
    {
      view,
      observe: (event, consumed) => {
        const up = UP_KEYS.has(event.key) || (event.key === " " && event.shiftKey);
        const end = event.key === "End";
        if (
          (!up && !end) ||
          consumed ||
          event.isComposing ||
          event.altKey ||
          // Browsers scroll to an end for Ctrl+Home and Ctrl+End, as for the bare keys.
          (event.ctrlKey && event.key !== "Home" && event.key !== "End") ||
          event.metaKey ||
          (event.shiftKey && event.key !== " ") ||
          !isElementOfAnyWindow(event.target) ||
          eventPathContainsSelector(event, TYPE_TO_FOCUS_EDITABLE_SELECTOR) ||
          (event.key === " " && eventPathContainsSelector(event, SPACE_ACTIVATED_SELECTOR)) ||
          doc.querySelector(TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR)
        ) {
          return;
        }
        const inside = scroller.contains(event.target);
        if (
          inside
            ? !isTimelineScrollTarget(event.target, scroller, up ? -1 : 1)
            : (event.target !== doc.body && event.target !== doc.documentElement) ||
              isInSideChatPane(scroller)
        ) {
          return;
        }
        on.gesture();
        if (up) on.release();
        else on.end();
      },
    },
  );
  return () => {
    controller.abort();
    unregister();
  };
}
