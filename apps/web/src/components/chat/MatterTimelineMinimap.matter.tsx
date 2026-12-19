import { use, type ComponentProps } from "react";

import { useMatterChatMinimapSetting } from "../../matterChatMinimap";
import { MatterBotChatPresentationCtx } from "../bots/matter/chat/botChatPresentation";
import { TIMELINE_MINIMAP_MIN_ITEMS } from "./MessagesTimeline.logic";
import { TimelineMinimap } from "./TimelineMinimap";

/** A scroll counts as the reader's own only this soon after their input in the chat. */
const USER_SCROLL_INTENT_MS = 400;
/** Scroll events stop this long before the strip starts its fade hold (matter/chat-minimap.css). */
const SCROLL_SETTLE_MS = 150;
const OPEN_FLASH_SETTLE_MS = 600;

/**
 * Matter: wraps upstream's minimap in a `display: contents` box whose attributes
 * matter/chat-minimap.css reads. Passive listeners only toggle attributes, so a
 * scroll or pointer move never re-renders React.
 */
export function MatterTimelineMinimap(props: ComponentProps<typeof TimelineMinimap>) {
  const [mode] = useMatterChatMinimapSetting();
  if (use(MatterBotChatPresentationCtx) || mode === "hidden") return null;
  if (mode === "always") return <TimelineMinimap {...props} />;
  // Listen once the minimap renders, so Auto's opening flash lands on it.
  const ready = props.items.length >= TIMELINE_MINIMAP_MIN_ITEMS;
  return (
    <div
      className="contents"
      data-matter-minimap={mode}
      ref={!ready ? undefined : mode === "auto" ? wakeOnReaderActivity : wakeNearEdge}
    >
      <TimelineMinimap {...props} />
    </div>
  );
}

const passive = { capture: true, passive: true } as const;

function wakeNearEdge(wrapper: HTMLDivElement) {
  const area = wrapper.parentElement;
  if (!area) return;
  const onPointerMove = (event: PointerEvent) => {
    if (event.pointerType === "touch") return;
    const rect = wrapper.firstElementChild?.getBoundingClientRect();
    const near =
      rect !== undefined &&
      event.clientX >= rect.left &&
      event.clientX <= rect.right &&
      event.clientY >= rect.top &&
      event.clientY <= rect.bottom;
    wrapper.toggleAttribute("data-matter-minimap-near", near);
  };
  // Not in capture: there it would also hear every descendant's pointerleave.
  const onPointerLeave = () => wrapper.removeAttribute("data-matter-minimap-near");
  area.addEventListener("pointermove", onPointerMove, passive);
  area.addEventListener("pointerleave", onPointerLeave, { passive: true });
  return () => {
    area.removeEventListener("pointermove", onPointerMove, passive);
    area.removeEventListener("pointerleave", onPointerLeave);
  };
}

function wakeOnReaderActivity(wrapper: HTMLDivElement) {
  const area = wrapper.parentElement;
  if (!area) return;
  let intentAt = -Infinity;
  let pointerHeld = false;
  let settleTimer: ReturnType<typeof setTimeout> | undefined;

  const wake = (settleMs = SCROLL_SETTLE_MS) => {
    wrapper.setAttribute("data-matter-minimap-scrolling", "");
    clearTimeout(settleTimer);
    settleTimer = setTimeout(
      () => wrapper.removeAttribute("data-matter-minimap-scrolling"),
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
  window.addEventListener("pointerup", onPointerUp, passive);
  area.addEventListener("scroll", onScroll, passive);
  const stopNearEdge = wakeNearEdge(wrapper);
  // Shown once as a chat opens, as macOS flashes overlay scrollers, so it can be found;
  // held a little longer because a cold start measures the side gutter after this.
  wake(OPEN_FLASH_SETTLE_MS);
  return () => {
    clearTimeout(settleTimer);
    stopNearEdge?.();
    area.removeEventListener("wheel", noteIntent, passive);
    area.removeEventListener("touchmove", noteIntent, passive);
    area.removeEventListener("keydown", noteIntent, passive);
    area.removeEventListener("pointerdown", onPointerDown, passive);
    window.removeEventListener("pointerup", onPointerUp, passive);
    area.removeEventListener("scroll", onScroll, passive);
  };
}
