import { use, useLayoutEffect, type ComponentProps } from "react";

import { useMatterChatMinimapSetting } from "../../matterChatMinimap";
import { MatterBotChatPresentationCtx } from "../bots/matter/chat/botChatPresentation";
import { TIMELINE_MINIMAP_MIN_ITEMS } from "./MessagesTimeline.logic";
import { TimelineMinimap } from "./TimelineMinimap";

/** A scroll counts as the reader's own only this soon after their input in the chat. */
const USER_SCROLL_INTENT_MS = 400;
/** Scroll events stop this long before the strip starts its fade hold (matter/chat-minimap.css). */
const SCROLL_SETTLE_MS = 150;
const OPEN_FLASH_SETTLE_MS = 600;

export function MatterTimelineMinimap(props: ComponentProps<typeof TimelineMinimap>) {
  const [mode] = useMatterChatMinimapSetting();
  const hidden = use(MatterBotChatPresentationCtx) || mode === "hidden";
  const { scrollNode } = props;
  const ready = !hidden && props.items.length >= TIMELINE_MINIMAP_MIN_ITEMS;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Mark the portal host and bind its listeners before the minimap paints.
  useLayoutEffect(() => {
    if (!ready || mode === "always") return;
    scrollNode.setAttribute("data-matter-minimap", mode);
    const stop = mode === "auto" ? wakeOnReaderActivity(scrollNode) : wakeNearEdge(scrollNode);
    return () => {
      stop();
      scrollNode.removeAttribute("data-matter-minimap");
      scrollNode.removeAttribute("data-matter-minimap-near");
      scrollNode.removeAttribute("data-matter-minimap-scrolling");
    };
  }, [scrollNode, mode, ready]);

  return hidden ? null : <TimelineMinimap {...props} />;
}

const passive = { capture: true, passive: true } as const;

function wakeNearEdge(scrollNode: HTMLElement) {
  const area = scrollNode.parentElement ?? scrollNode;
  const onPointerMove = (event: PointerEvent) => {
    if (event.pointerType === "touch") return;
    const rect = scrollNode
      .querySelector<HTMLElement>('[data-testid="timeline-minimap"]')
      ?.getBoundingClientRect();
    const near =
      rect !== undefined &&
      event.clientX >= rect.left &&
      event.clientX <= rect.right &&
      event.clientY >= rect.top &&
      event.clientY <= rect.bottom;
    scrollNode.toggleAttribute("data-matter-minimap-near", near);
  };
  // Not in capture: there it would also hear every descendant's pointerleave.
  const onPointerLeave = () => scrollNode.removeAttribute("data-matter-minimap-near");
  area.addEventListener("pointermove", onPointerMove, passive);
  area.addEventListener("pointerleave", onPointerLeave, { passive: true });
  return () => {
    area.removeEventListener("pointermove", onPointerMove, passive);
    area.removeEventListener("pointerleave", onPointerLeave);
  };
}

function wakeOnReaderActivity(scrollNode: HTMLElement) {
  const area = scrollNode.parentElement ?? scrollNode;
  const view = scrollNode.ownerDocument.defaultView ?? window;
  let intentAt = -Infinity;
  let pointerHeld = false;
  let settleTimer: ReturnType<typeof setTimeout> | undefined;

  const wake = (settleMs = SCROLL_SETTLE_MS) => {
    scrollNode.setAttribute("data-matter-minimap-scrolling", "");
    clearTimeout(settleTimer);
    settleTimer = setTimeout(
      () => scrollNode.removeAttribute("data-matter-minimap-scrolling"),
      settleMs,
    );
  };
  // Only input inside the chat counts: a send from the composer scrolls it too.
  const inChat = (event: Event) =>
    event.target instanceof Element && event.target.closest(".messages-timeline-scroll") !== null;
  const noteIntent = (event: Event) => {
    if (inChat(event)) intentAt = performance.now();
  };
  const onPointerDown = (event: PointerEvent) => {
    if (!inChat(event)) return;
    pointerHeld = true;
    intentAt = performance.now();
  };
  const onPointerUp = () => {
    pointerHeld = false;
  };
  // Streaming follow and jumps scroll too; like macOS overlay scrollers, only the reader's scrolls wake it.
  const onScroll = (event: Event) => {
    if (!(event.target instanceof Element)) return;
    if (!event.target.classList.contains("messages-timeline-scroll")) return;
    if (!pointerHeld && performance.now() - intentAt > USER_SCROLL_INTENT_MS) return;
    wake();
  };

  area.addEventListener("wheel", noteIntent, passive);
  area.addEventListener("touchmove", noteIntent, passive);
  area.addEventListener("keydown", noteIntent, passive);
  area.addEventListener("pointerdown", onPointerDown, passive);
  view.addEventListener("pointerup", onPointerUp, passive);
  area.addEventListener("scroll", onScroll, passive);
  const stopNearEdge = wakeNearEdge(scrollNode);
  // Shown once as a chat opens, as macOS flashes overlay scrollers, so it can be found;
  // held a little longer because a cold start measures the side gutter after this.
  wake(OPEN_FLASH_SETTLE_MS);
  return () => {
    clearTimeout(settleTimer);
    stopNearEdge();
    area.removeEventListener("wheel", noteIntent, passive);
    area.removeEventListener("touchmove", noteIntent, passive);
    area.removeEventListener("keydown", noteIntent, passive);
    area.removeEventListener("pointerdown", onPointerDown, passive);
    view.removeEventListener("pointerup", onPointerUp, passive);
    area.removeEventListener("scroll", onScroll, passive);
  };
}
