import {
  SEND_TO_TOP_ANCHOR_OFFSET,
  sendToTopFinished,
  sendToTopProgress,
} from "@t3tools/client-runtime/matter/send-to-top";
import type { LegendListRef } from "@legendapp/list/react";
import { useLayoutEffect, useState } from "react";

import { observeResize } from "../../lib/observeResize";
import type { MessagesTimelineRow } from "./MessagesTimeline.logic";
import { releasableEndSpace, resolveSendPlacement } from "./matterSendPlacement.matter";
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

/** The previous exchange's start: the nearest user message above the sent one. */
function previousUserRowId(list: LegendListRef, anchorIndex: number): string | undefined {
  const rows = list.getState().data as ReadonlyArray<MessagesTimelineRow>;
  for (let index = anchorIndex - 1; index >= 0; index -= 1) {
    const row = rows[index];
    if (row?.kind === "message" && row.message.role === "user") return row.id;
  }
  return undefined;
}

interface LiftInput {
  readonly list: LegendListRef;
  readonly anchorIndex: number;
  readonly composerInset: () => number;
  readonly isCurrent: () => boolean;
  readonly onRest?: ((top: number) => void) | undefined;
  /** The scroll the message was sent at, before the list followed the new end; `null` when it was sent from far above. */
  readonly sentFromScrollTop?: number | null | undefined;
}

const CLAIM_SCROLL_MAX_MS = 100;

/**
 * Moves a sent bubble to its rest (`resolveSendPlacement`) on ChatGPT's curve,
 * reporting the rest first so the room kept below matches it. Layout above
 * moving it mid-rise carries the rise on from there. Resolves true once it rests.
 */
export async function liftSentMessage(input: LiftInput): Promise<boolean> {
  const scrollNode = input.list.getScrollableNode();
  if (!scrollNode) return false;
  // The rise scrolls the DOM itself. A list scroll request in place first ends the
  // list's initial scroll to the end, which it retries and would pull the message down.
  await Promise.race([
    input.list.scrollToOffset({ offset: scrollNode.scrollTop, animated: false }),
    new Promise((resolve) => setTimeout(resolve, CLAIM_SCROLL_MAX_MS)),
  ]);
  return input.isCurrent() ? riseSentMessage(input) : false;
}

function riseSentMessage(input: LiftInput): Promise<boolean> {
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
  const visibleHeight = scrollNode.clientHeight - input.composerInset();
  // Where the message landed at the scroll it was sent at: placement judges that view.
  const contentTop = start.top + scrollNode.scrollTop;
  const sentScrollTop =
    input.sentFromScrollTop === null
      ? contentTop - visibleHeight
      : (input.sentFromScrollTop ?? scrollNode.scrollTop);
  const landedTop = contentTop - sentScrollTop;
  const predecessorDistance = (): number | null => {
    const previousId = previousUserRowId(input.list, input.anchorIndex);
    if (previousId === undefined) return null;
    const previous = rowElement(scrollNode, previousId);
    if (previous) {
      return (
        start.top - (previous.getBoundingClientRect().top - scrollNode.getBoundingClientRect().top)
      );
    }
    // Scrolled far from it, the previous exchange may not be mounted; the list still knows where it is.
    const state = input.list.getState();
    const anchorPosition = state.positionByKey(rowId);
    const previousPosition = state.positionByKey(previousId);
    const anchorRow = rowElement(scrollNode, rowId);
    if (anchorPosition === undefined || previousPosition === undefined || !anchorRow) return null;
    const lead =
      start.top - (anchorRow.getBoundingClientRect().top - scrollNode.getBoundingClientRect().top);
    return anchorPosition + lead - previousPosition;
  };
  const restTop = resolveSendPlacement({
    top: landedTop,
    height: start.height,
    scrollTop: sentScrollTop,
    visibleHeight,
    predecessorDistance: predecessorDistance(),
    anchorOffset: SEND_TO_TOP_ANCHOR_OFFSET,
  }).top;
  input.onRest?.(restTop);
  // The rise starts where the message landed; one sent below the fold starts at
  // the bottom edge, so the rise never sweeps the whole history past.
  let from = Math.min(landedTop, Math.max(restTop, visibleHeight));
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

/**
 * Room reserved above the pinned bubble for rows a message leads with (a model
 * switch, a fresh session), which the server's copy can bring after the rise.
 */
const LEAD_ROOM = 48;

/** Quiet time after the reader's last scroll before unused room below goes. */
const RELEASE_SPACE_DELAY_MS = 150;

/**
 * Holds a resting sent bubble through layout changes above it and reports its
 * lead rows' reach (`lead`). The reader's input lets go; after they scroll,
 * room below that is off screen goes (`trim`, added to the anchor offset).
 */
export function useMatterSentMessagePin(
  viewport: HTMLElement | null,
  rowId: string | null,
  navigation: () => TimelineViewport | null,
  measures: {
    /** Where the bubble rests, from the chat's top edge. */
    readonly restTop: () => number;
    /** The room the list keeps below the turn now. */
    readonly endSpace: () => number;
    readonly composerInset: () => number;
    /** The row is laid out in the list. */
    readonly found: () => void;
  },
): { readonly lead: number; readonly room: number; readonly trim: number } {
  const [lead, setLead] = useState<{ readonly rowId: string; readonly px: number } | null>(null);
  const [trim, setTrim] = useState<{ readonly rowId: string; readonly px: number } | null>(null);
  const { restTop, endSpace, composerInset, found: onFound } = measures;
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
      let released = false;
      let releaseTimer: ReturnType<typeof setTimeout> | undefined;
      // The end space a release was computed from, until the list applies it.
      let releasedFrom: number | null = null;
      let height = scroller.scrollHeight;
      let ownScrollTop: number | null = null;
      const hold = () => {
        height = scroller.scrollHeight;
        const drift = pin(row, scroller) - restTop();
        if (!resting) {
          resting = Math.abs(drift) <= 1;
          return;
        }
        if (Math.abs(drift) <= 0.5) return;
        scroller.scrollTop += drift;
        ownScrollTop = scroller.scrollTop;
      };
      const releaseSpace = () => {
        releaseTimer = undefined;
        const space = endSpace();
        // The list has not applied the last release yet; the next scroll tries again.
        if (space === releasedFrom) return;
        const px = releasableEndSpace({
          endSpace: space,
          hiddenBelow: scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight,
          composerInset: composerInset(),
        });
        if (px < 1) return;
        releasedFrom = space;
        setTrim((current) => ({ rowId, px: (current?.rowId === rowId ? current.px : 0) + px }));
      };
      // The browser clamps the scroll when content above folds away, so only a
      // scroll with no layout change behind it (a jump) lets go here; the
      // reader's input lets go through the viewport's navigation.
      const onScroll = () => {
        if (released) {
          clearTimeout(releaseTimer);
          releaseTimer = setTimeout(releaseSpace, RELEASE_SPACE_DELAY_MS);
        }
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
        if (input.source === "pointer" && !input.onScrollbar) return;
        resting = false;
        released = true;
      });
      scroller.addEventListener("scroll", onScroll, { passive: true });
      hold();
      return () => {
        clearTimeout(releaseTimer);
        stopObserving();
        stopListening?.();
        scroller.removeEventListener("scroll", onScroll);
      };
    };
    const find = () => {
      const row = rowElement(viewport, rowId);
      const scroller = row?.closest<HTMLElement>(".messages-timeline-scroll");
      if (row && scroller) {
        stop = keep(row, scroller);
        onFound();
      } else if (attempts > 0) {
        attempts -= 1;
        frame = requestAnimationFrame(find);
      }
    };
    find();
    return () => {
      cancelAnimationFrame(frame);
      stop?.();
    };
  }, [composerInset, endSpace, navigation, onFound, restTop, viewport, rowId]);
  const px = lead?.rowId === rowId ? lead.px : 0;
  return {
    lead: px,
    room: Math.max(LEAD_ROOM, px),
    trim: trim?.rowId === rowId ? trim.px : 0,
  };
}
