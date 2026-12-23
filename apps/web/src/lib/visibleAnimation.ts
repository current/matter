interface ObservedAnimation {
  element: HTMLElement | SVGElement;
  document: Document;
  intersecting: boolean;
}

const animations = new Map<Element, ObservedAnimation>();
const visibilityCounts = new Map<Document, number>();
let observer: IntersectionObserver | null = null;
let reducedMotion: MediaQueryList | null = null;

function setRunning(element: HTMLElement | SVGElement, running: boolean) {
  element.style.setProperty("--visible-animation-state", running ? "running" : "paused");
  element.style.setProperty("--visible-animation-will-change", running ? "transform" : "auto");
  // Chrome keeps a compositor layer for every paused transform animation, and each one pulls the
  // content painted over it onto layers of its own; CSS drops idle animations by this attribute.
  element.toggleAttribute("data-animation-idle", !running);
}

function updateAnimation(animation: ObservedAnimation) {
  setRunning(
    animation.element,
    animation.intersecting &&
      animation.document.visibilityState === "visible" &&
      !reducedMotion?.matches,
  );
}

function updateAnimations() {
  for (const animation of animations.values()) updateAnimation(animation);
}

function releaseVisibility(ownerDocument: Document) {
  const remaining = (visibilityCounts.get(ownerDocument) ?? 1) - 1;
  if (remaining > 0) {
    visibilityCounts.set(ownerDocument, remaining);
    return;
  }
  visibilityCounts.delete(ownerDocument);
  ownerDocument.removeEventListener("visibilitychange", updateAnimations);
}

export function observeVisibleAnimation(element: HTMLElement | SVGElement | null) {
  if (element === null) return;
  setRunning(element, false);
  if (typeof IntersectionObserver === "undefined") return;

  if (observer === null) {
    reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    reducedMotion.addEventListener("change", updateAnimations);
    observer = new IntersectionObserver((entries, source) => {
      if (source !== observer) return;
      for (const entry of entries) {
        const animation = animations.get(entry.target);
        if (!animation) continue;
        animation.intersecting = entry.isIntersecting;
        updateAnimation(animation);
      }
    });
  }

  const ownerDocument = element.ownerDocument;
  const previous = animations.get(element);
  if (previous?.document !== ownerDocument) {
    if (previous) releaseVisibility(previous.document);
    const count = visibilityCounts.get(ownerDocument) ?? 0;
    if (count === 0) ownerDocument.addEventListener("visibilitychange", updateAnimations);
    visibilityCounts.set(ownerDocument, count + 1);
  }
  const animation = { element, document: ownerDocument, intersecting: false };
  animations.set(element, animation);
  observer.observe(element);

  return () => {
    if (animations.get(element) !== animation) return;
    animations.delete(element);
    releaseVisibility(animation.document);
    observer?.unobserve(element);
    setRunning(element, false);
    if (animations.size === 0) {
      observer?.disconnect();
      observer = null;
      reducedMotion?.removeEventListener("change", updateAnimations);
      reducedMotion = null;
    }
  };
}
