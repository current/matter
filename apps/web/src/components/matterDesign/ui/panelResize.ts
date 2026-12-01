// A full-window overlay keeps pointer events in the page while dragging over iframes/webviews.
export function createPanelResizeOverlay(cursor = "col-resize"): HTMLDivElement {
  const overlay = document.createElement("div");
  overlay.setAttribute("data-panel-resize-overlay", "true");
  overlay.style.position = "fixed";
  overlay.style.inset = "0";
  overlay.style.zIndex = "2147483647";
  overlay.style.cursor = cursor;
  overlay.style.background = "transparent";
  document.body.append(overlay);
  return overlay;
}

export function removePanelResizeOverlay(overlay: HTMLDivElement): void {
  overlay.remove();
}

/** Routes the overlay's pointer moves to `onMove` until release, cancel, blur or leaving. */
export function attachPanelPointerOverlaySession(
  overlay: HTMLElement,
  handlers: {
    onMove: (event: PointerEvent) => void;
    onRelease: () => void;
    onAbort: () => void;
  },
): () => void {
  const onMove = (event: PointerEvent) => {
    if (event.buttons === 0) return handlers.onAbort();
    handlers.onMove(event);
  };
  const onRelease = () => handlers.onRelease();
  const onAbort = () => handlers.onAbort();
  overlay.addEventListener("pointermove", onMove);
  overlay.addEventListener("pointerup", onRelease);
  overlay.addEventListener("pointercancel", onAbort);
  window.addEventListener("blur", onAbort);
  document.addEventListener("mouseleave", onAbort);
  return () => {
    overlay.removeEventListener("pointermove", onMove);
    overlay.removeEventListener("pointerup", onRelease);
    overlay.removeEventListener("pointercancel", onAbort);
    window.removeEventListener("blur", onAbort);
    document.removeEventListener("mouseleave", onAbort);
  };
}
