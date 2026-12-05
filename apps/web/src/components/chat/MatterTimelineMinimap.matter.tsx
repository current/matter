import type { ComponentProps } from "react";

import { useMatterChatMinimapSetting } from "../../matterChatMinimap";
import { TimelineMinimap } from "./TimelineMinimap";

/** A scroll counts as the reader's own only this soon after their input (wheel, key, touch). */
const USER_SCROLL_INTENT_MS = 400;
/** Scroll events stop this long before the strip starts its fade delay (matter/chat-minimap.css). */
const SCROLL_SETTLE_MS = 150;

/**
 * Matter: wraps upstream's minimap in a `display: contents` box whose attributes
 * matter/chat-minimap.css reads. Auto mode wakes it from passive listeners that
 * only toggle attributes, so a scroll never re-renders React.
 */
export function MatterTimelineMinimap(props: ComponentProps<typeof TimelineMinimap>) {
  const [mode] = useMatterChatMinimapSetting();
  if (mode === "hidden") return null;
  if (mode === "always") return <TimelineMinimap {...props} />;
  return (
    <div
      className="contents"
      data-matter-minimap={mode}
      ref={mode === "auto" ? wakeOnReaderActivity : undefined}
    >
      <TimelineMinimap {...props} />
    </div>
  );
}

function wakeOnReaderActivity(wrapper: HTMLDivElement) {
  const area = wrapper.parentElement;
  if (!area) return;
  let intentAt = -Infinity;
  let pointerHeld = false;
  let settleTimer: ReturnType<typeof setTimeout> | undefined;

  const noteIntent = () => {
    intentAt = performance.now();
  };
  const onPointerDown = () => {
    pointerHeld = true;
    noteIntent();
  };
  const onPointerUp = () => {
    pointerHeld = false;
  };
  // Streaming follow and jumps scroll too; like macOS overlay scrollers, only the reader's scrolls wake it.
  const onScroll = (event: Event) => {
    if (!(event.target instanceof Element)) return;
    if (!event.target.classList.contains("messages-timeline-scroll")) return;
    if (!pointerHeld && performance.now() - intentAt > USER_SCROLL_INTENT_MS) return;
    wrapper.setAttribute("data-matter-minimap-scrolling", "");
    clearTimeout(settleTimer);
    settleTimer = setTimeout(
      () => wrapper.removeAttribute("data-matter-minimap-scrolling"),
      SCROLL_SETTLE_MS,
    );
  };
  const onPointerMove = (event: PointerEvent) => {
    if (event.pointerType === "touch") return;
    const minimap = wrapper.firstElementChild;
    const rect = minimap?.getBoundingClientRect();
    const near =
      rect !== undefined &&
      event.clientX >= rect.left &&
      event.clientX <= rect.right &&
      event.clientY >= rect.top &&
      event.clientY <= rect.bottom;
    wrapper.toggleAttribute("data-matter-minimap-near", near);
  };
  const onPointerLeave = () => wrapper.removeAttribute("data-matter-minimap-near");

  const passive = { capture: true, passive: true } as const;
  area.addEventListener("wheel", noteIntent, passive);
  area.addEventListener("touchmove", noteIntent, passive);
  area.addEventListener("keydown", noteIntent, passive);
  area.addEventListener("pointerdown", onPointerDown, passive);
  window.addEventListener("pointerup", onPointerUp, passive);
  area.addEventListener("scroll", onScroll, passive);
  area.addEventListener("pointermove", onPointerMove, passive);
  area.addEventListener("pointerleave", onPointerLeave, passive);
  return () => {
    clearTimeout(settleTimer);
    area.removeEventListener("wheel", noteIntent, passive);
    area.removeEventListener("touchmove", noteIntent, passive);
    area.removeEventListener("keydown", noteIntent, passive);
    area.removeEventListener("pointerdown", onPointerDown, passive);
    window.removeEventListener("pointerup", onPointerUp, passive);
    area.removeEventListener("scroll", onScroll, passive);
    area.removeEventListener("pointermove", onPointerMove, passive);
    area.removeEventListener("pointerleave", onPointerLeave, passive);
  };
}
