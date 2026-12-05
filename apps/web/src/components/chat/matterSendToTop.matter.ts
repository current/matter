import {
  SEND_TO_TOP_ANCHOR_OFFSET,
  pinnedMessageMaxHeight,
  pinnedMessageTop,
  sendToTopFinished,
  sendToTopProgress,
} from "@t3tools/client-runtime/matter/send-to-top";
import type { LegendListRef } from "@legendapp/list/react";
import { useLayoutEffect, useState } from "react";

import { observeResize } from "../../lib/observeResize";
import type { TimelineViewport } from "./timelineViewport";

export {
  SEND_TO_TOP_ANCHOR_OFFSET,
  resolveSentMessageEndSpace,
} from "@t3tools/client-runtime/matter/send-to-top";
export { useMatterSendToTopEnabled } from "../../matterSendToTop";

function rowElement(scrollNode: HTMLElement, rowId: string): HTMLElement | null {
  return scrollNode.querySelector<HTMLElement>(`[data-timeline-row-id="${CSS.escape(rowId)}"]`);
}

function bubbleElement(row: HTMLElement): HTMLElement {
  return row.querySelector<HTMLElement>("[data-user-message-bubble]") ?? row;
}

const FRAME_MS = 1000 / 60;
const MAX_WAIT_MS = 400;

/**
 * Lifts a sent bubble under the chat's top edge on ChatGPT's curve. When layout
 * above moves it mid-rise (a work log folding), the rise carries on from there
 * instead of scrolling back. Resolves true once it rests, false when abandoned.
 */
export function liftSentMessage(input: {
  readonly list: LegendListRef;
  readonly anchorIndex: number;
  readonly composerInset: () => number;
  readonly isCurrent: () => boolean;
}): Promise<boolean> {
  const scrollNode = input.list.getScrollableNode();
  const row = input.list.getState().data[input.anchorIndex] as { readonly id?: string } | undefined;
  const rowId = row?.id;
  if (!scrollNode || rowId === undefined) return Promise.resolve(false);
  const measure = () => {
    const element = rowElement(scrollNode, rowId);
    if (!element) return null;
    const rect = bubbleElement(element).getBoundingClientRect();
    return { top: rect.top - scrollNode.getBoundingClientRect().top, height: rect.height };
  };
  const start = measure();
  if (!start) return Promise.resolve(false);
  const restTop = pinnedMessageTop({
    anchorOffset: SEND_TO_TOP_ANCHOR_OFFSET,
    messageHeight: start.height,
    visibleHeight: scrollNode.clientHeight - input.composerInset(),
  });
  let from = start.top;
  let placed = start.top;
  /** Whether the scroll fell short of the curve: the room below isn't laid out yet. */
  const place = (progress: number): boolean => {
    const current = measure();
    if (!current) return false;
    // Layout above moved the bubble up: carry on from there. A downward shift is
    // scrolled away instead, so the rise never reverses.
    if (current.top < placed) from += current.top - placed;
    const target = from + (restTop - from) * progress;
    if (Math.abs(current.top - target) >= 0.5) {
      scrollNode.scrollTo({
        top: scrollNode.scrollTop + current.top - target,
        behavior: "instant",
      });
    }
    placed = measure()?.top ?? current.top;
    return placed - target > 2;
  };
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    place(1);
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    // The first step runs in the frame that found the message laid out.
    let startedAt = performance.now() - FRAME_MS;
    let elapsed = 0;
    let lastNow = performance.now();
    let blocked = false;
    // Until the room below lands the scroll is clamped, so the clock waits (up
    // to MAX_WAIT_MS) rather than spending the curve standing still.
    let waited = 0;
    // Rows landing mid-rise (the server's copy, a fold) are re-placed before they paint.
    const rowNode = rowElement(scrollNode, rowId);
    const stopObserving = rowNode
      ? observeResize(rowNode, () => place(sendToTopProgress(elapsed)))
      : () => {};
    const finish = (rested: boolean) => {
      stopObserving();
      resolve(rested);
    };
    const step = (now: number) => {
      if (!input.isCurrent()) return finish(false);
      if (blocked && waited < MAX_WAIT_MS) {
        waited += now - lastNow;
        startedAt += now - lastNow;
      }
      lastNow = now;
      elapsed = Math.max(elapsed, now - startedAt);
      blocked = place(sendToTopProgress(elapsed));
      if (sendToTopFinished(elapsed)) return finish(true);
      requestAnimationFrame(step);
    };
    step(performance.now());
  });
}

// The same band that re-arms following the end.
const PAST_END_PX = 40;

/**
 * The scroll-to-end button's rule while a turn is pinned: the reply has run
 * past the bottom edge. The room kept under a short reply is not content.
 */
export function pinnedReplyRunsPastEnd(
  list: LegendListRef | null,
  reservedSpace: number,
): boolean | undefined {
  const state = list?.getState();
  if (!state) return undefined;
  const { contentLength, scroll, scrollLength } = state;
  return contentLength - scroll - scrollLength - reservedSpace > PAST_END_PX;
}

/** How much of a tall sent message stays in view once pinned, so its reply still shows below it. */
export function useMatterPinnedMessageMaxHeight(
  viewport: HTMLElement | null,
  composerInset: number,
  enabled: boolean,
): number | undefined {
  const [measured, setMeasured] = useState<{
    readonly viewport: HTMLElement;
    readonly height: number;
  } | null>(null);
  const target = enabled ? viewport : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks the chat viewport's height, which changes only when the window or panes resize
  useLayoutEffect(() => {
    if (!target) return;
    const read = () => {
      const height = target.clientHeight;
      setMeasured((current) =>
        current?.viewport === target && current.height === height
          ? current
          : { viewport: target, height },
      );
    };
    read();
    return observeResize(target, read);
  }, [target]);
  if (!target || measured?.viewport !== target) return undefined;
  return pinnedMessageMaxHeight(measured.height - composerInset);
}

/**
 * Room reserved above the pinned bubble for rows a message leads with (a model
 * switch, a fresh session), which the server's copy can bring after the rise.
 */
const LEAD_ROOM = 48;

/**
 * Keeps a sent bubble pinned: reports how far the rows it leads with reach
 * above it (so LegendList reserves room for them), and while it rests at the
 * pin, holds it there through layout changes before they paint (lead rows
 * arriving, a work log above folding). The reader's input lets go.
 */
export function useMatterSentMessagePin(
  viewport: HTMLElement | null,
  rowId: string | null,
  navigation: () => TimelineViewport | null,
): { readonly lead: number; readonly room: number } {
  const [lead, setLead] = useState<{ readonly rowId: string; readonly px: number } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the pinned row's DOM, which LegendList lays out outside React's commit
  useLayoutEffect(() => {
    if (!viewport || rowId === null) return;
    let frame = 0;
    let attempts = 60;
    let stop: (() => void) | undefined;
    const pin = (row: HTMLElement, scroller: HTMLElement) => {
      const scrollerTop = scroller.getBoundingClientRect().top;
      const rowTop = row.getBoundingClientRect().top;
      const bubbleTop = bubbleElement(row).getBoundingClientRect().top;
      const px = Math.max(0, Math.round(bubbleTop - rowTop));
      setLead((current) =>
        current?.rowId === rowId && current.px === px ? current : { rowId, px },
      );
      return bubbleTop - scrollerTop;
    };
    const keep = (row: HTMLElement, scroller: HTMLElement) => {
      let resting = false;
      let height = scroller.scrollHeight;
      let ownScrollTop: number | null = null;
      const hold = () => {
        height = scroller.scrollHeight;
        const drift = pin(row, scroller) - SEND_TO_TOP_ANCHOR_OFFSET;
        if (!resting) {
          resting = Math.abs(drift) <= 1;
          return;
        }
        if (Math.abs(drift) <= 0.5) return;
        scroller.scrollTop += drift;
        ownScrollTop = scroller.scrollTop;
      };
      // The browser clamps the scroll when content above folds away, so only a
      // scroll with no layout change behind it (a jump) lets go here; the
      // reader's input lets go through the viewport's navigation.
      const onScroll = () => {
        if (scroller.scrollTop === ownScrollTop) return;
        ownScrollTop = null;
        if (resting && scroller.scrollHeight === height) resting = false;
        hold();
      };
      const stopObserving = observeResize(
        scroller.firstElementChild ? [row, scroller.firstElementChild] : row,
        hold,
      );
      const stopListening = navigation()?.subscribe((input) => {
        if (input.source !== "pointer" || input.onScrollbar) resting = false;
      });
      scroller.addEventListener("scroll", onScroll, { passive: true });
      hold();
      return () => {
        stopObserving();
        stopListening?.();
        scroller.removeEventListener("scroll", onScroll);
      };
    };
    const find = () => {
      const row = rowElement(viewport, rowId);
      const scroller = row?.closest<HTMLElement>(".messages-timeline-scroll");
      if (row && scroller) stop = keep(row, scroller);
      else if (attempts > 0) {
        attempts -= 1;
        frame = requestAnimationFrame(find);
      }
    };
    find();
    return () => {
      cancelAnimationFrame(frame);
      stop?.();
    };
  }, [navigation, viewport, rowId]);
  const px = lead?.rowId === rowId ? lead.px : 0;
  return { lead: px, room: Math.max(LEAD_ROOM, px) };
}
