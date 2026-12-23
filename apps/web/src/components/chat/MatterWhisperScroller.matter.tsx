import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { flushSync } from "react-dom";

import { observeResize } from "~/lib/observeResize";

/** The open row's share of the chat column, its head and footer included. */
const COLUMN_SHARE = 0.4;
/** Chat kept in view over the composer when a tall draft and the open row compete. */
const CHAT_RESERVE_PX = 96;
const MIN_HEIGHT_PX = 64;
const FADE_PX = 16;

/** The height left for the lines, or null outside a chat column (the stylesheet's cap applies). */
function capFor(scroller: HTMLElement): number | null {
  const glide = scroller.closest<HTMLElement>("[data-matter-smooth-height]");
  const wrap = scroller.closest<HTMLElement>("[data-matter-whisper-wrap]");
  const overlay = scroller.closest<HTMLElement>("[data-chat-composer-overlay]");
  const column =
    overlay?.offsetParent ?? scroller.closest<HTMLElement>("[data-chat-canvas]") ?? null;
  const view = scroller.parentElement;
  const glideContent = glide?.firstElementChild;
  if (!glide || !wrap || !column || !view || !(glideContent instanceof HTMLElement)) return null;
  const columnBox = column.getBoundingClientRect();
  const glideBox = glide.getBoundingClientRect();
  const chrome = view.offsetHeight - scroller.offsetHeight;
  // Measured around the gliding box, so neither the glide nor this cap feeds back into it.
  const others =
    columnBox.bottom -
    glideBox.bottom +
    (overlay ? glideBox.top - overlay.getBoundingClientRect().top : 0) +
    (glideContent.offsetHeight - wrap.offsetHeight);
  return Math.max(
    MIN_HEIGHT_PX,
    Math.floor(
      Math.min(
        columnBox.height * COLUMN_SHARE - chrome,
        columnBox.height - others - chrome - CHAT_RESERVE_PX,
      ),
    ),
  );
}

/**
 * What scrolls between the open live row's head and footer. `positionRef` carries the scroll offset to
 * the copy that fades out as the row folds. A new `revealKey` (an approval) scrolls to the top,
 * where approvals are.
 */
export function MatterWhisperScroller(props: {
  readonly ghost: boolean;
  readonly positionRef: RefObject<number>;
  readonly revealKey?: string;
  readonly children: ReactNode;
}) {
  const { ghost, positionRef, revealKey = "" } = props;
  const scrollerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fits the scroller to the chat column and fades the edges that hide lines
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    const content = contentRef.current;
    if (!scroller || !content) return;
    const fade = () => {
      const above = scroller.scrollTop;
      const below = scroller.scrollHeight - scroller.clientHeight - above;
      scroller.style.setProperty("--mlr-fade-top", `${Math.min(FADE_PX, Math.max(0, above))}px`);
      scroller.style.setProperty("--mlr-fade-bottom", `${Math.min(FADE_PX, Math.max(0, below))}px`);
    };
    const fit = () => {
      const cap = capFor(scroller);
      if (cap !== null) scroller.style.maxHeight = `${cap}px`;
      fade();
    };
    fit();
    if (ghost) scroller.scrollTop = positionRef.current;
    else positionRef.current = scroller.scrollTop;
    fade();
    const onScroll = () => {
      if (!ghost) positionRef.current = scroller.scrollTop;
      fade();
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    const overlay = scroller.closest<HTMLElement>("[data-chat-composer-overlay]");
    const column = overlay?.offsetParent ?? scroller.closest("[data-chat-canvas]");
    const composer = overlay ?? scroller.closest("[data-matter-composer]");
    const stopObserving = observeResize(
      [scroller, content, column, composer].filter((element) => element != null),
      fit,
    );
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      stopObserving();
    };
  }, [ghost, positionRef]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- brings a new approval into view
  useLayoutEffect(() => {
    if (!ghost && revealKey !== "") scrollerRef.current?.scrollTo({ top: 0 });
  }, [ghost, revealKey]);

  return (
    <div ref={scrollerRef} data-matter-live-scroll="" data-matter-height-scroll="">
      <div ref={contentRef} data-matter-live-scroll-content="">
        {props.children}
      </div>
    </div>
  );
}

/** Folds or opens the row and keeps focus on its toggle, which React replaces. */
export function toggleMatterWhisper(from: Element, change: () => void) {
  const row = from.closest("[data-matter-whisper-row]");
  flushSync(change);
  row
    ?.querySelector<HTMLElement>("[data-matter-live-active] button[data-matter-live-toggle]")
    ?.focus({ preventScroll: true });
}

/** Escape with focus in the open row folds it instead of stopping the chat's run. */
export function foldMatterWhisperOnEscape(event: KeyboardEvent<HTMLElement>, fold: () => void) {
  // A footer popover's keys bubble here through React's tree; it closes itself.
  if (event.key !== "Escape" || !event.currentTarget.contains(event.target as Node)) return;
  event.preventDefault();
  event.stopPropagation();
  toggleMatterWhisper(event.currentTarget, fold);
}
