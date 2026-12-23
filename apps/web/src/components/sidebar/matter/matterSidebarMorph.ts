import { useLayoutEffect, useRef, type RefObject } from "react";

const MATTER_SIDEBAR_MORPH_DURATION_MS = 260;
const MATTER_SIDEBAR_MORPH_EASE = "cubic-bezier(0.32, 0.72, 0, 1)";
const COLLAPSE_CONTENT_EASE = "cubic-bezier(0.16, 1, 0.3, 1)";
const REVEAL_EASE = "cubic-bezier(0.22, 1, 0.36, 1)";
const DRAG_SUPPRESS_MS = 80;

interface RectBox {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

interface PillMorphContext {
  readonly fromRect: RectBox;
  readonly toRect: RectBox;
  readonly fromRadius: number;
  readonly toRadius: number;
  readonly animation: Animation;
}

interface ClipMorphContext {
  readonly fromClipRight: number;
  readonly toClipRight: number;
  readonly animation: Animation;
}

type MorphElement = HTMLElement | SVGElement;

interface ActiveMorph {
  readonly direction: "collapsing" | "expanding";
  readonly animations: Animation[];
  readonly hiddenElements: MorphElement[];
  readonly ringOnlyElements: MorphElement[];
  readonly hiddenDotElements: HTMLElement[];
  readonly hiddenPillElements: HTMLElement[];
  readonly pillElement: HTMLElement | null;
  readonly pillContext: PillMorphContext | null;
  readonly clipContext: ClipMorphContext | null;
  readonly contentSample: HTMLElement | null;
  readonly navCardElement: HTMLElement | null;
  readonly statusLabelElement: HTMLElement | null;
  readonly railElement: HTMLElement;
  readonly unmatchedRailElements: ReadonlySet<HTMLElement>;
  readonly badgeElements: ReadonlySet<HTMLElement>;
  readonly ringElements: ReadonlySet<SVGElement>;
  cleaned: boolean;
}

interface LiveMotionState {
  readonly opacity: string;
  readonly transform: string;
}

interface LiveBadgeState {
  readonly opacity: string;
  readonly scale: string;
}

function toRectBox(rect: DOMRect | RectBox): RectBox {
  return {
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height,
  };
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function lerp(from: number, to: number, progress: number): number {
  return from + (to - from) * progress;
}

function lerpRect(from: RectBox, to: RectBox, progress: number): RectBox {
  return {
    left: lerp(from.left, to.left, progress),
    top: lerp(from.top, to.top, progress),
    width: lerp(from.width, to.width, progress),
    height: lerp(from.height, to.height, progress),
  };
}

function animationProgress(animation: Animation): number {
  const progress = animation.effect?.getComputedTiming().progress;
  return typeof progress === "number" && Number.isFinite(progress) ? clamp01(progress) : 1;
}

function prefersReducedMotion(): boolean {
  return (
    (typeof document !== "undefined" &&
      document.documentElement.dataset.matterPanelAnimations === "off") ||
    (typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches)
  );
}

function resolveSynchronizedDuration(inset: HTMLElement | null, gap: HTMLElement | null): number {
  for (const element of [inset, gap]) {
    if (!element || typeof element.getAnimations !== "function") continue;
    for (const animation of element.getAnimations()) {
      if (
        typeof CSSTransition !== "undefined" &&
        animation instanceof CSSTransition &&
        animation.playState === "running"
      ) {
        const duration = animation.effect?.getTiming().duration;
        if (typeof duration === "number" && Number.isFinite(duration) && duration > 0) {
          return duration;
        }
      }
    }
  }
  return MATTER_SIDEBAR_MORPH_DURATION_MS;
}

function isMorphElementVisibleInOpenSidebar(
  element: MorphElement,
  timelineRoot: HTMLElement,
  scrollList: HTMLElement | null,
): boolean {
  const rect = element.getBoundingClientRect();
  if (rect.width <= 0.5 || rect.height <= 0.5) return false;
  const style = getComputedStyle(element);
  if (style.display === "none" || style.visibility === "hidden") return false;
  const timelineRect = timelineRoot.getBoundingClientRect();
  if (timelineRect.width <= 0 || timelineRect.height <= 0) return false;
  const centerY = rect.top + rect.height / 2;
  if (centerY < timelineRect.top || centerY > timelineRect.bottom) return false;
  if (scrollList && scrollList.contains(element)) {
    const listRect = scrollList.getBoundingClientRect();
    if (rect.bottom <= listRect.top + 4 || rect.top >= listRect.bottom - 4) {
      return false;
    }
  }
  return true;
}

function isMorphElementVisibleInRail(element: MorphElement, railRect: RectBox): boolean {
  const rect = element.getBoundingClientRect();
  if (rect.width <= 0.5 || rect.height <= 0.5) return false;
  const style = getComputedStyle(element);
  if (style.display === "none" || style.visibility === "hidden") return false;
  const railBottom = railRect.top + railRect.height;
  if (rect.bottom <= railRect.top + 4 || rect.top >= railBottom - 4) {
    return false;
  }
  return true;
}

function collectMorphMap(root: ParentNode): Map<string, MorphElement> {
  const result = new Map<string, MorphElement>();
  for (const node of root.querySelectorAll<MorphElement>("[data-matter-morph-id]")) {
    const id = node.dataset.matterMorphId;
    if (id && !result.has(id)) {
      result.set(id, node);
    }
  }
  return result;
}

/** A row's highlight: a nav row or rail button is the link itself, a thread row only holds it. */
function activePillHost(element: Element): HTMLElement | null {
  return element.closest<HTMLElement>('[aria-current="page"], .mts-row[data-active]');
}

function collectExpandRevealTargets(
  timelineRoot: HTMLElement,
  glidingElements: ReadonlyArray<Element>,
): HTMLElement[] {
  const targets: HTMLElement[] = [];
  const holdsGliding = (node: Element) => glidingElements.some((gliding) => node.contains(gliding));
  const pushAll = (selector: string, root: ParentNode = timelineRoot) => {
    for (const node of root.querySelectorAll<HTMLElement>(selector)) {
      const rect = node.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) targets.push(node);
    }
  };
  pushAll(".mts-brand .mfs-wn");
  pushAll(".mts-nav .mts-ni > span");
  pushAll(".mts-nav .mts-ni > .mts-kbd");
  pushAll(".mts-act");
  // Fading a section or row would fade the pinned icon gliding into it, so reveal around the icon.
  for (const section of timelineRoot.querySelectorAll<HTMLElement>(".mts-list > :not(.mfs-crew)")) {
    if (!holdsGliding(section)) {
      if (section.getBoundingClientRect().height > 0) targets.push(section);
      continue;
    }
    pushAll(".mts-sec", section);
    for (const row of section.querySelectorAll<HTMLElement>(".mlf-rows > li")) {
      if (holdsGliding(row)) pushAll(".mts-l1 > :not(.mts-pi, .mts-more), .mts-l2, .mlf-subs", row);
      else if (row.getBoundingClientRect().height > 0) targets.push(row);
    }
  }
  pushAll(".mfs-crew .mfs-crew-head");
  for (const mark of timelineRoot.querySelectorAll<HTMLElement>(
    ".mfs-crew :is(.mcb-face, .mcb-tile)",
  )) {
    if (!holdsGliding(mark) && mark.getBoundingClientRect().height > 0) targets.push(mark);
  }
  pushAll(".mfs-crew .mcb-txt");
  pushAll(".mfs-crew .mcb-more");
  pushAll(".mfs-crew .mcb-sep");
  pushAll(".mfs-crew .mfs-tree");
  pushAll(".mfs-notices");
  pushAll(".mlf-use-row");
  pushAll(".mts-foot .mts-set > span");
  pushAll(".mts-foot .mts-help");
  pushAll(".mts-foot .mlf-foot-update");
  return targets;
}

function buildIconTransform(
  fromRect: RectBox,
  toRect: RectBox,
): {
  readonly from: string;
  readonly to: string;
} {
  const dx = fromRect.left + fromRect.width / 2 - (toRect.left + toRect.width / 2);
  const dy = fromRect.top + fromRect.height / 2 - (toRect.top + toRect.height / 2);
  const sx = toRect.width > 0 ? fromRect.width / toRect.width : 1;
  const sy = toRect.height > 0 ? fromRect.height / toRect.height : 1;
  const useScale = Math.abs(sx - 1) > 0.02 || Math.abs(sy - 1) > 0.02;
  return {
    from: useScale
      ? `translate3d(${dx}px, ${dy}px, 0px) scale(${sx}, ${sy})`
      : `translate3d(${dx}px, ${dy}px, 0px)`,
    to: useScale ? "translate3d(0px, 0px, 0px) scale(1, 1)" : "translate3d(0px, 0px, 0px)",
  };
}

function buildTransformInOwnSpace(
  ownRect: RectBox,
  fromRect: RectBox,
  toRect: RectBox,
): {
  readonly from: string;
  readonly to: string;
} {
  const ownCx = ownRect.left + ownRect.width / 2;
  const ownCy = ownRect.top + ownRect.height / 2;
  const fromDx = fromRect.left + fromRect.width / 2 - ownCx;
  const fromDy = fromRect.top + fromRect.height / 2 - ownCy;
  const toDx = toRect.left + toRect.width / 2 - ownCx;
  const toDy = toRect.top + toRect.height / 2 - ownCy;
  const fromSx = ownRect.width > 0 ? fromRect.width / ownRect.width : 1;
  const fromSy = ownRect.height > 0 ? fromRect.height / ownRect.height : 1;
  const toSx = ownRect.width > 0 ? toRect.width / ownRect.width : 1;
  const toSy = ownRect.height > 0 ? toRect.height / ownRect.height : 1;
  return {
    from: `translate3d(${fromDx.toFixed(2)}px, ${fromDy.toFixed(2)}px, 0px) scale(${fromSx.toFixed(4)}, ${fromSy.toFixed(4)})`,
    to: `translate3d(${toDx.toFixed(2)}px, ${toDy.toFixed(2)}px, 0px) scale(${toSx.toFixed(4)}, ${toSy.toFixed(4)})`,
  };
}

function buildGlyphKeyframes(
  element: MorphElement,
  fromRect: RectBox,
  toRect: RectBox,
  fromColor: string,
  toColor: string,
  fromOpacity?: number,
): Keyframe[] {
  const { from, to } = buildIconTransform(fromRect, toRect);
  const startFrame: Keyframe = { transform: from };
  const endFrame: Keyframe = { transform: to };
  if (
    element instanceof SVGElement &&
    fromColor !== "" &&
    toColor !== "" &&
    fromColor !== toColor
  ) {
    startFrame.color = fromColor;
    endFrame.color = toColor;
  }
  if (fromOpacity !== undefined && fromOpacity < 0.99) {
    startFrame.opacity = fromOpacity;
    endFrame.opacity = 1;
  }
  return [startFrame, endFrame];
}

function readEffectiveOpacity(element: Element, stopAt: Element): number {
  let opacity = 1;
  for (let node: Element | null = element; node && node !== stopAt; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (style.display === "none" || style.visibility === "hidden") return 0;
    const nodeOpacity = Number.parseFloat(style.opacity);
    if (!Number.isFinite(nodeOpacity)) return 0;
    opacity *= nodeOpacity;
    if (opacity <= 0.001) return 0;
  }
  return opacity;
}

function isOpaqueBackground(color: string): boolean {
  return color !== "" && color !== "transparent" && color !== "rgba(0, 0, 0, 0)";
}

function readComputedOpacity(element: Element, pseudoElement?: string): number | null {
  const parsed = Number.parseFloat(getComputedStyle(element, pseudoElement).opacity);
  return Number.isFinite(parsed) ? parsed : null;
}

function readComputedTransform(element: Element, pseudoElement?: string): string {
  const value = getComputedStyle(element, pseudoElement).transform;
  return value === "none" || value === "" ? "translate3d(0px, 0px, 0px)" : value;
}

function cleanupActiveMorph(morph: ActiveMorph, wrapper: HTMLElement | null): void {
  if (morph.cleaned) return;
  morph.cleaned = true;
  const transitionSuppressed = new Set<MorphElement>([
    ...morph.hiddenElements,
    ...morph.ringOnlyElements,
    ...morph.hiddenPillElements,
  ]);
  for (const element of transitionSuppressed) {
    element.style.transition = "none";
  }
  if (wrapper) {
    delete wrapper.dataset.matterMorph;
  }
  delete morph.railElement.dataset.morphScrolled;
  for (const element of morph.hiddenElements) {
    delete element.dataset.morphHidden;
  }
  for (const element of morph.ringOnlyElements) {
    delete element.dataset.morphRingOnly;
  }
  for (const element of morph.hiddenDotElements) {
    delete element.dataset.morphDotHidden;
  }
  for (const element of morph.hiddenPillElements) {
    delete element.dataset.morphPillHidden;
  }
  morph.pillElement?.remove();
  for (const animation of morph.animations) {
    try {
      animation.cancel();
    } catch {
      // Ignore already-detached animations.
    }
  }
  // Commit restored visibility, opacity, and active-pill backgrounds with transitions disabled
  // so handoff never fires CSS opacity or background-color transitions, then drop the override.
  if (transitionSuppressed.size > 0) {
    void (wrapper ?? document.documentElement).offsetWidth;
    for (const element of transitionSuppressed) {
      element.style.removeProperty("transition");
    }
  }
}

/**
 * Coordinates the desktop sidebar collapse/expand shared-element FLIP morph between the open
 * Timeline sidebar and the collapsed 38px icon rail. All motion runs through compositor-friendly
 * WAAPI transforms, opacity, and clip-path, with full mid-flight interruption and zero rest layers.
 */
export function useMatterSidebarMorph(railRef: RefObject<HTMLElement | null>, open: boolean): void {
  const previousOpenRef = useRef(open);
  const activeMorphRef = useRef<ActiveMorph | null>(null);
  const lastDragEndRef = useRef(0);
  const syncDragStateRef = useRef<(() => void) | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks resize-drag end timestamps, settles post-drag layout without trailing slide, and clears WAAPI animations on unmount
  useLayoutEffect(() => {
    const rail = railRef.current;
    const wrapper = rail?.closest<HTMLElement>('[data-slot="sidebar-wrapper"]') ?? null;
    if (!wrapper) return;

    let wasDragging = wrapper.hasAttribute("data-sidebar-drag-state");
    let dragSettleFrame: number | null = null;

    const clearDragSettle = () => {
      if (dragSettleFrame !== null) {
        cancelAnimationFrame(dragSettleFrame);
        dragSettleFrame = null;
      }
      delete wrapper.dataset.matterDragSettling;
    };

    const syncDragState = () => {
      const dragging = wrapper.hasAttribute("data-sidebar-drag-state");
      if (wasDragging && !dragging) {
        lastDragEndRef.current = performance.now();
        wrapper.dataset.matterDragSettling = "";
        if (dragSettleFrame !== null) cancelAnimationFrame(dragSettleFrame);
        // Keep transition suppression across the React commit AND the first painted frame so
        // post-drag inset/gap styles commit instantaneously without a trailing slide.
        dragSettleFrame = requestAnimationFrame(() => {
          dragSettleFrame = requestAnimationFrame(() => {
            dragSettleFrame = null;
            void wrapper.offsetWidth;
            delete wrapper.dataset.matterDragSettling;
          });
        });
      } else if (dragging) {
        clearDragSettle();
        if (activeMorphRef.current) {
          cleanupActiveMorph(activeMorphRef.current, wrapper);
          activeMorphRef.current = null;
        }
      }
      wasDragging = dragging;
    };

    syncDragStateRef.current = syncDragState;

    const observer =
      typeof MutationObserver === "undefined"
        ? null
        : new MutationObserver(() => {
            syncDragState();
          });
    observer?.observe(wrapper, {
      attributes: true,
      attributeFilter: ["data-sidebar-drag-state"],
    });

    return () => {
      syncDragStateRef.current = null;
      observer?.disconnect();
      clearDragSettle();
      if (activeMorphRef.current) {
        cleanupActiveMorph(activeMorphRef.current, wrapper);
        activeMorphRef.current = null;
      }
    };
  }, [railRef]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- runs synchronous WAAPI FLIP measurements before paint whenever desktop sidebar open state flips
  useLayoutEffect(() => {
    if (previousOpenRef.current === open) return;
    previousOpenRef.current = open;

    // Drain any drag-end attribute removal synchronously before checking drag suppression.
    syncDragStateRef.current?.();

    const rail = railRef.current;
    const wrapper = rail?.closest<HTMLElement>('[data-slot="sidebar-wrapper"]') ?? null;
    if (!rail || !wrapper) return;

    const cancelCurrent = () => {
      if (activeMorphRef.current) {
        cleanupActiveMorph(activeMorphRef.current, wrapper);
        activeMorphRef.current = null;
      }
    };

    if (
      prefersReducedMotion() ||
      wrapper.hasAttribute("data-matter-settings-host") ||
      wrapper.hasAttribute("data-sidebar-drag-state") ||
      wrapper.hasAttribute("data-matter-drag-settling") ||
      performance.now() - lastDragEndRef.current < DRAG_SUPPRESS_MS
    ) {
      cancelCurrent();
      return;
    }

    const sidebarRoot = wrapper.querySelector<HTMLElement>(
      ':scope > [data-slot="sidebar"][data-side="left"]',
    );
    const sidebarContainer =
      sidebarRoot?.querySelector<HTMLElement>(':scope > [data-slot="sidebar-container"]') ?? null;
    const sidebarGap =
      sidebarRoot?.querySelector<HTMLElement>(':scope > [data-slot="sidebar-gap"]') ?? null;
    const timelineRoot =
      sidebarContainer?.querySelector<HTMLElement>('[data-matter-sidebar="timeline"]') ?? null;
    const inset = wrapper.querySelector<HTMLElement>(':scope > [data-slot="sidebar-inset"]');
    if (!sidebarContainer || !timelineRoot) {
      cancelCurrent();
      return;
    }

    const collapsing = !open;
    const previousMorph = activeMorphRef.current;
    const wasReversing = previousMorph !== null;

    // 1. Capture live visual positions, colors, and opacities BEFORE cancelling any in-flight
    //    animations so mid-flight reversals resume seamlessly from the exact current pixel.
    const liveSourceRects = new Map<string, RectBox>();
    const liveSourceColors = new Map<string, string>();
    const liveSourceOpacities = new Map<string, number>();
    const liveSourceElements = new Map<string, MorphElement>();
    let liveClipRight: number | null = null;
    let livePillRect: RectBox | null = null;
    let livePillRadius: number | null = null;
    let liveContentOpacity: number | null = null;
    let liveContentTransform: string | null = null;
    let liveNavCardOpacity: number | null = null;
    let liveNavCardTransform: string | null = null;
    let liveStatusLabelOpacity: number | null = null;
    const liveUnmatchedRailStates = new Map<HTMLElement, LiveMotionState>();
    const liveBadgeStates = new Map<HTMLElement, LiveBadgeState>();
    const liveRingOpacities = new Map<SVGElement, number>();

    if (previousMorph) {
      // Inspect both sides and keep whichever copy is actually painted on screen (highest
      // non-zero effective opacity), so reversing between matched and unmatched paths preserves
      // the live face/glyph rectangle and opacity with zero cutoff gap or flash.
      const preferredRoots = collapsing ? [sidebarContainer, rail] : [rail, sidebarContainer];
      for (const root of preferredRoots) {
        for (const [id, element] of collectMorphMap(root)) {
          const effectiveOpacity = readEffectiveOpacity(element, wrapper);
          if (effectiveOpacity <= 0) continue;
          const prevOpacity = liveSourceOpacities.get(id) ?? 0;
          if (effectiveOpacity <= prevOpacity) continue;
          const rect = element.getBoundingClientRect();
          if (rect.width > 0.5 && rect.height > 0.5) {
            liveSourceRects.set(id, toRectBox(rect));
            liveSourceOpacities.set(id, effectiveOpacity);
            liveSourceElements.set(id, element);
            if (element instanceof SVGElement) {
              liveSourceColors.set(id, getComputedStyle(element).color);
            }
          }
        }
      }
      if (previousMorph.clipContext) {
        const progress = animationProgress(previousMorph.clipContext.animation);
        liveClipRight = lerp(
          previousMorph.clipContext.fromClipRight,
          previousMorph.clipContext.toClipRight,
          progress,
        );
      }
      if (previousMorph.pillContext) {
        const progress = animationProgress(previousMorph.pillContext.animation);
        livePillRect = lerpRect(
          previousMorph.pillContext.fromRect,
          previousMorph.pillContext.toRect,
          progress,
        );
        livePillRadius = lerp(
          previousMorph.pillContext.fromRadius,
          previousMorph.pillContext.toRadius,
          progress,
        );
      }
      if (previousMorph.contentSample) {
        liveContentOpacity = readComputedOpacity(previousMorph.contentSample);
        liveContentTransform = readComputedTransform(previousMorph.contentSample);
      }
      if (previousMorph.navCardElement) {
        liveNavCardOpacity = readComputedOpacity(previousMorph.navCardElement, "::before");
        liveNavCardTransform = readComputedTransform(previousMorph.navCardElement, "::before");
      }
      if (previousMorph.statusLabelElement) {
        liveStatusLabelOpacity = readComputedOpacity(previousMorph.statusLabelElement);
      }
      for (const element of previousMorph.unmatchedRailElements) {
        const style = getComputedStyle(element);
        liveUnmatchedRailStates.set(element, {
          opacity: style.opacity,
          transform: style.transform === "none" ? "translate3d(0px, 0px, 0px)" : style.transform,
        });
      }
      for (const badge of previousMorph.badgeElements) {
        const style = getComputedStyle(badge);
        liveBadgeStates.set(badge, {
          opacity: style.opacity,
          scale: style.scale === "none" || style.scale === "" ? "1" : style.scale,
        });
      }
      for (const ring of previousMorph.ringElements) {
        const opacity = readComputedOpacity(ring);
        if (opacity !== null) liveRingOpacities.set(ring, opacity);
      }
      // If a Crew face was unmatched on the previous morph (e.g., short-window expand@30ms) and
      // its rail button is the active visible source being reversed back to collapse, preserve its
      // ring's own resting opacity (1) so effective ring opacity stays continuous instead of
      // dropping to 0 while the parent face fades back up.
      for (const element of previousMorph.unmatchedRailElements) {
        const ring = element.querySelector<SVGElement>(".mcb-face[data-ring] .mcb-ring");
        if (!ring || liveRingOpacities.has(ring)) continue;
        const face = ring.closest<MorphElement>("[data-matter-morph-id]");
        const id = face?.dataset.matterMorphId;
        if (!id || liveSourceElements.get(id) !== face) continue;
        const opacity = readComputedOpacity(ring);
        if (opacity !== null) liveRingOpacities.set(ring, opacity);
      }
      // 2. Cancel prior animations cleanly before measuring destination resting coordinates.
      cleanupActiveMorph(previousMorph, wrapper);
      activeMorphRef.current = null;
    }

    // 3. Measure the resting 38px rail rect and scroll offset BEFORE activating morph attributes.
    //    When collapsing into a scrolled rail, keep overflow-y: auto (data-morph-scrolled) so
    //    scrollTop never resets to 0 or jumps on cleanup.
    const railRect = toRectBox(rail.getBoundingClientRect());
    if (collapsing && rail.scrollTop > 0) {
      rail.dataset.morphScrolled = "";
    }
    wrapper.dataset.matterMorph = collapsing ? "collapsing" : "expanding";

    const sidebarRect = toRectBox(sidebarContainer.getBoundingClientRect());
    const timelineRect = toRectBox(timelineRoot.getBoundingClientRect());
    if (railRect.width <= 0 || sidebarRect.width <= 0) {
      delete wrapper.dataset.matterMorph;
      delete rail.dataset.morphScrolled;
      return;
    }

    const duration = resolveSynchronizedDuration(inset, sidebarGap);
    const maxClipRight = Math.max(0, sidebarRect.width - railRect.width);
    const scrollList = timelineRoot.querySelector<HTMLElement>(".mts-list");

    const openMorphs = collectMorphMap(sidebarContainer);
    const railMorphs = collectMorphMap(rail);

    // 4. Match shared elements visible in BOTH the open sidebar and the rail's visible viewport.
    interface MatchedPair {
      readonly id: string;
      readonly openEl: MorphElement;
      readonly railEl: MorphElement;
      readonly openRect: RectBox;
      readonly railRect: RectBox;
      readonly openColor: string;
      readonly railColor: string;
    }

    const matchedPairs: MatchedPair[] = [];
    const matchedRailIds = new Set<string>();

    for (const [id, railEl] of railMorphs) {
      const openEl = openMorphs.get(id);
      if (!openEl) continue;
      if (!isMorphElementVisibleInOpenSidebar(openEl, timelineRoot, scrollList)) continue;
      if (!isMorphElementVisibleInRail(railEl, railRect)) continue;
      const rRect = toRectBox(railEl.getBoundingClientRect());
      const oRect = toRectBox(openEl.getBoundingClientRect());
      // When expanding an element inside .mts-list (e.g., Crew faces), its open element is clipped
      // vertically by scrollList. Skip matching if its starting rail center sits outside scrollList's
      // viewport so it never clips invisible at frame 0 and pops in mid-flight.
      if (!collapsing && scrollList && scrollList.contains(openEl)) {
        const listRect = scrollList.getBoundingClientRect();
        const sourceRect = liveSourceRects.get(id) ?? rRect;
        const sourceCenterY = sourceRect.top + sourceRect.height / 2;
        if (sourceCenterY < listRect.top + 4 || sourceCenterY > listRect.bottom - 4) {
          continue;
        }
      }
      matchedPairs.push({
        id,
        openEl,
        railEl,
        openRect: oRect,
        railRect: rRect,
        openColor: getComputedStyle(openEl).color,
        railColor: getComputedStyle(railEl).color,
      });
      matchedRailIds.add(id);
    }

    // Check for an active-page pill pair BEFORE hiding backgrounds.
    let activePillPair: {
      readonly openRow: HTMLElement;
      readonly railBtn: HTMLElement;
      readonly openRowRect: RectBox;
      readonly railBtnRect: RectBox;
      readonly openRadius: number;
      readonly railRadius: number;
      readonly background: string;
    } | null = null;

    for (const pair of matchedPairs) {
      const openRow = activePillHost(pair.openEl);
      const railBtn = activePillHost(pair.railEl);
      if (!openRow || !railBtn) continue;
      const openRowStyle = getComputedStyle(openRow);
      const railBtnStyle = getComputedStyle(railBtn);
      const background = isOpaqueBackground(railBtnStyle.backgroundColor)
        ? railBtnStyle.backgroundColor
        : openRowStyle.backgroundColor;
      if (!isOpaqueBackground(background)) continue;
      activePillPair = {
        openRow,
        railBtn,
        openRowRect: toRectBox(openRow.getBoundingClientRect()),
        railBtnRect: toRectBox(railBtn.getBoundingClientRect()),
        openRadius: Number.parseFloat(openRowStyle.borderRadius) || 10,
        railRadius: Number.parseFloat(railBtnStyle.borderRadius) || 7,
        background,
      };
      break;
    }

    const animations: Animation[] = [];
    const hiddenElements: MorphElement[] = [];
    const ringOnlyElements: MorphElement[] = [];
    const hiddenDotElements: HTMLElement[] = [];
    const hiddenPillElements: HTMLElement[] = [];
    const unmatchedRailElements = new Set<HTMLElement>();
    const badgeElements = new Set<HTMLElement>();
    const ringElements = new Set<SVGElement>();

    // 5. Continuous clip on the Timeline sidebar body locked to the inset card's edge.
    const fromClipRight = liveClipRight ?? (collapsing ? 0 : maxClipRight);
    const toClipRight = collapsing ? maxClipRight : 0;
    const clipAnimation = timelineRoot.animate(
      [
        { clipPath: `inset(0px ${fromClipRight}px 0px 0px)` },
        { clipPath: `inset(0px ${toClipRight}px 0px 0px)` },
      ],
      {
        duration,
        easing: MATTER_SIDEBAR_MORPH_EASE,
        fill: "forwards",
      },
    );
    animations.push(clipAnimation);

    // 6. Active page highlight pill morph mounted inside timelineRoot at z-index: -1 so it paints
    //    above .mts-nav::before (z-index: -2) and below row icons/labels on both collapse and expand.
    let pillElement: HTMLElement | null = null;
    let pillContext: PillMorphContext | null = null;
    if (activePillPair) {
      const fromRect =
        livePillRect ?? (collapsing ? activePillPair.openRowRect : activePillPair.railBtnRect);
      const toRect = collapsing ? activePillPair.railBtnRect : activePillPair.openRowRect;
      const fromRadius =
        livePillRadius ?? (collapsing ? activePillPair.openRadius : activePillPair.railRadius);
      const toRadius = collapsing ? activePillPair.railRadius : activePillPair.openRadius;

      activePillPair.openRow.dataset.morphPillHidden = "";
      activePillPair.railBtn.dataset.morphPillHidden = "";
      hiddenPillElements.push(activePillPair.openRow, activePillPair.railBtn);

      const maxWidth = Math.max(fromRect.width, toRect.width);
      const maxHeight = Math.max(fromRect.height, toRect.height);
      pillElement = document.createElement("div");
      pillElement.className = "msr-morph-pill";
      pillElement.setAttribute("aria-hidden", "true");
      pillElement.style.width = `${maxWidth}px`;
      pillElement.style.height = `${maxHeight}px`;
      pillElement.style.backgroundColor = activePillPair.background;
      timelineRoot.append(pillElement);

      const fromLocalX = fromRect.left - timelineRect.left;
      const fromLocalY = fromRect.top - timelineRect.top;
      const toLocalX = toRect.left - timelineRect.left;
      const toLocalY = toRect.top - timelineRect.top;
      const fromClip = `inset(0px ${Math.max(0, maxWidth - fromRect.width)}px ${Math.max(0, maxHeight - fromRect.height)}px 0px round ${fromRadius}px)`;
      const toClip = `inset(0px ${Math.max(0, maxWidth - toRect.width)}px ${Math.max(0, maxHeight - toRect.height)}px 0px round ${toRadius}px)`;
      const pillAnimation = pillElement.animate(
        [
          {
            transform: `translate3d(${fromLocalX}px, ${fromLocalY}px, 0px)`,
            clipPath: fromClip,
          },
          {
            transform: `translate3d(${toLocalX}px, ${toLocalY}px, 0px)`,
            clipPath: toClip,
          },
        ],
        {
          duration,
          easing: MATTER_SIDEBAR_MORPH_EASE,
          fill: "forwards",
        },
      );
      animations.push(pillAnimation);
      pillContext = { fromRect, toRect, fromRadius, toRadius, animation: pillAnimation };
    }

    // 7. Shared-element FLIP glides (zero duplicate glyphs!).
    for (const pair of matchedPairs) {
      if (collapsing) {
        pair.openEl.dataset.morphHidden = "";
        hiddenElements.push(pair.openEl);
        const openButton = pair.openEl.closest<HTMLElement>(".mts-ib[data-has-needs]");
        if (openButton) {
          openButton.dataset.morphDotHidden = "";
          hiddenDotElements.push(openButton);
        }

        const hasLiveSource = liveSourceRects.has(pair.id);
        const fromRect = hasLiveSource
          ? liveSourceRects.get(pair.id)!
          : wasReversing
            ? pair.railRect
            : pair.openRect;
        const fromColor = liveSourceColors.get(pair.id) ?? pair.openColor;
        const fromOpacity = hasLiveSource
          ? liveSourceOpacities.get(pair.id)
          : wasReversing
            ? 0
            : undefined;
        animations.push(
          pair.railEl.animate(
            buildGlyphKeyframes(
              pair.railEl,
              fromRect,
              pair.railRect,
              fromColor,
              pair.railColor,
              fromOpacity,
            ),
            {
              duration,
              easing: MATTER_SIDEBAR_MORPH_EASE,
              fill: "none",
            },
          ),
        );

        const railButton = pair.railEl.closest<HTMLElement>(".msr-i");
        const badge = railButton?.querySelector<HTMLElement>(".msr-badge") ?? null;
        if (badge) {
          badgeElements.add(badge);
          const liveBadge = liveBadgeStates.get(badge);
          const badgeDelay = wasReversing ? 0 : Math.round(duration * 0.42);
          // Lock the badge's position to its glyph's exact translation timeline while animating
          // opacity and scale independently so it never drifts away on collapse or reversals.
          const badgeStartDx =
            fromRect.left + fromRect.width / 2 - (pair.railRect.left + pair.railRect.width / 2);
          const badgeStartDy =
            fromRect.top + fromRect.height / 2 - (pair.railRect.top + pair.railRect.height / 2);
          animations.push(
            badge.animate(
              [
                { translate: `${badgeStartDx.toFixed(2)}px ${badgeStartDy.toFixed(2)}px` },
                { translate: "0px 0px" },
              ],
              {
                duration,
                easing: MATTER_SIDEBAR_MORPH_EASE,
                fill: "none",
              },
            ),
          );
          animations.push(
            badge.animate(
              [
                liveBadge
                  ? { opacity: liveBadge.opacity, scale: liveBadge.scale }
                  : { opacity: 0, scale: "0.65" },
                { opacity: 1, scale: "1" },
              ],
              {
                duration: Math.max(100, duration - badgeDelay),
                delay: badgeDelay,
                easing: REVEAL_EASE,
                fill: "backwards",
              },
            ),
          );
        }

        const ring = pair.railEl.hasAttribute("data-ring")
          ? pair.railEl.querySelector<SVGElement>(".mcb-ring")
          : null;
        if (ring) {
          const targetOpacity = readComputedOpacity(ring);
          if (targetOpacity !== null && targetOpacity > 0) {
            ringElements.add(ring);
            const liveRingOpacity = liveRingOpacities.get(ring);
            const ringDelay = wasReversing ? 0 : Math.round(duration * 0.32);
            animations.push(
              ring.animate([{ opacity: liveRingOpacity ?? 0 }, { opacity: targetOpacity }], {
                duration: Math.max(100, duration - ringDelay),
                delay: ringDelay,
                easing: REVEAL_EASE,
                fill: "backwards",
              }),
            );
          }
        }
      } else {
        const railButton = pair.railEl.closest<HTMLElement>(".msr-i");
        const badge = railButton?.querySelector<HTMLElement>(".msr-badge") ?? null;
        const ring = pair.railEl.hasAttribute("data-ring")
          ? pair.railEl.querySelector<SVGElement>(".mcb-ring")
          : null;
        const startRingOpacity = ring
          ? (liveRingOpacities.get(ring) ?? readComputedOpacity(ring) ?? 0)
          : 0;
        const hasLiveSource = liveSourceRects.has(pair.id);
        const fromRect = hasLiveSource
          ? liveSourceRects.get(pair.id)!
          : wasReversing
            ? pair.openRect
            : pair.railRect;
        const fromColor = liveSourceColors.get(pair.id) ?? pair.railColor;
        const fromOpacity = hasLiveSource
          ? liveSourceOpacities.get(pair.id)
          : wasReversing
            ? 0
            : undefined;
        // Icons with significant remaining rightward travel (Search, Needs — on both ordinary and
        // reversed expansions) hold briefly at their live start rect so compositor-thread transform
        // never outruns the main-thread clip/inset card transition during live playback.
        const remainingTravelRight =
          pair.openRect.left + pair.openRect.width - (fromRect.left + fromRect.width);
        const travelsFarRight = remainingTravelRight > 48;
        const glyphDelay = travelsFarRight ? Math.min(32, Math.round(duration * 0.22)) : 0;
        const glyphDuration = Math.max(120, duration - glyphDelay);

        if (ring && startRingOpacity > 0.01) {
          // Keep ONLY .mcb-ring visible on the rail face while gliding it in lockstep with the
          // expanding open avatar (computed in pair.railRect's own coordinate space!) and fading
          // its outline out smoothly.
          if (railButton) {
            railButton.dataset.morphRingOnly = "";
            railButton.dataset.morphPillHidden = "";
            ringOnlyElements.push(railButton);
            hiddenPillElements.push(railButton);
          }
          pair.railEl.dataset.morphRingOnly = "";
          ringOnlyElements.push(pair.railEl);
          ringElements.add(ring);
          const { from: ringFrom, to: ringTo } = buildTransformInOwnSpace(
            pair.railRect,
            fromRect,
            pair.openRect,
          );
          animations.push(
            pair.railEl.animate([{ transform: ringFrom }, { transform: ringTo }], {
              duration: glyphDuration,
              delay: glyphDelay,
              easing: MATTER_SIDEBAR_MORPH_EASE,
              fill: glyphDelay > 0 ? "backwards" : "none",
            }),
          );
          animations.push(
            ring.animate([{ opacity: startRingOpacity }, { opacity: 0 }], {
              duration: Math.min(115, Math.round(duration * 0.44)),
              easing: COLLAPSE_CONTENT_EASE,
              fill: "forwards",
            }),
          );
        } else if (railButton && !badge) {
          railButton.dataset.morphHidden = "";
          hiddenElements.push(railButton);
        } else {
          pair.railEl.dataset.morphHidden = "";
          hiddenElements.push(pair.railEl);
          if (railButton) {
            railButton.dataset.morphPillHidden = "";
            hiddenPillElements.push(railButton);
          }
          if (badge) {
            badgeElements.add(badge);
            const liveBadge = liveBadgeStates.get(badge);
            // Lock the badge's position to its glyph's exact translation timeline while clearing
            // opacity and scale independently so it stays glued to the inbox icon as it fades.
            const badgeFromDx =
              fromRect.left + fromRect.width / 2 - (pair.railRect.left + pair.railRect.width / 2);
            const badgeFromDy =
              fromRect.top + fromRect.height / 2 - (pair.railRect.top + pair.railRect.height / 2);
            const badgeToDx =
              pair.openRect.left +
              pair.openRect.width / 2 -
              (pair.railRect.left + pair.railRect.width / 2);
            const badgeToDy =
              pair.openRect.top +
              pair.openRect.height / 2 -
              (pair.railRect.top + pair.railRect.height / 2);
            animations.push(
              badge.animate(
                [
                  { translate: `${badgeFromDx.toFixed(2)}px ${badgeFromDy.toFixed(2)}px` },
                  { translate: `${badgeToDx.toFixed(2)}px ${badgeToDy.toFixed(2)}px` },
                ],
                {
                  duration: glyphDuration,
                  delay: glyphDelay,
                  easing: MATTER_SIDEBAR_MORPH_EASE,
                  fill: glyphDelay > 0 ? "backwards" : "none",
                },
              ),
            );
            animations.push(
              badge.animate(
                [
                  liveBadge
                    ? { opacity: liveBadge.opacity, scale: liveBadge.scale }
                    : { opacity: 1, scale: "1" },
                  { opacity: 0, scale: "0.65" },
                ],
                {
                  duration: Math.min(48, Math.round(duration * 0.2)),
                  easing: COLLAPSE_CONTENT_EASE,
                  fill: "forwards",
                },
              ),
            );
          }
        }

        animations.push(
          pair.openEl.animate(
            buildGlyphKeyframes(
              pair.openEl,
              fromRect,
              pair.openRect,
              fromColor,
              pair.openColor,
              fromOpacity,
            ),
            {
              duration: glyphDuration,
              delay: glyphDelay,
              easing: MATTER_SIDEBAR_MORPH_EASE,
              fill: glyphDelay > 0 ? "backwards" : "none",
            },
          ),
        );
      }
    }

    // 8. Unmatched rail items visible in the rail's viewport (items not visible in the open
    //    sidebar, dividers, +N overflow): shift smoothly into place on collapse, tuck out on expand.
    let unmatchedIndex = 0;
    for (const child of Array.from(rail.children)) {
      if (!(child instanceof HTMLElement)) continue;
      const rect = child.getBoundingClientRect();
      if (rect.width <= 0.5 || rect.height <= 0.5) continue;
      const railBottom = railRect.top + railRect.height;
      if (rect.bottom <= railRect.top + 4 || rect.top >= railBottom - 4) continue;
      const morphTarget = child.matches("[data-matter-morph-id]")
        ? child
        : child.querySelector<MorphElement>("[data-matter-morph-id]");
      const morphId = morphTarget?.dataset.matterMorphId;
      if (morphId && matchedRailIds.has(morphId)) continue;

      unmatchedRailElements.add(child);
      const liveState = liveUnmatchedRailStates.get(child);
      const liveMorphRect = morphId ? liveSourceRects.get(morphId) : undefined;
      const liveMorphOpacity = morphId ? liveSourceOpacities.get(morphId) : undefined;
      if (collapsing) {
        // When a matched icon (e.g., a Crew face reversing from the open list in a short window)
        // travels vertically across this unmatched rail slot, hold this slot at its live opacity
        // until the flying icon clears it so two avatars never visibly merge mid-flight.
        const crossedByFlyingIcon = matchedPairs.some((pair) => {
          const pairFrom =
            liveSourceRects.get(pair.id) ?? (wasReversing ? pair.railRect : pair.openRect);
          if (Math.abs(pairFrom.top - pair.railRect.top) <= 28) return false;
          const minY = Math.min(pairFrom.top, pair.railRect.top);
          const maxY = Math.max(
            pairFrom.top + pairFrom.height,
            pair.railRect.top + pair.railRect.height,
          );
          return rect.bottom > minY && rect.top < maxY;
        });
        const rawDelay = Math.min(28 + unmatchedIndex * 16, 84);
        const delay = crossedByFlyingIcon
          ? Math.min(95, Math.round(duration * 0.38))
          : wasReversing
            ? 0
            : Math.min(rawDelay, Math.round(duration * 0.25));
        const itemDuration = Math.max(120, duration - delay);
        const startFrame = liveState
          ? { opacity: liveState.opacity, transform: liveState.transform }
          : liveMorphRect && morphTarget
            ? {
                opacity: liveMorphOpacity ?? 1,
                transform: buildIconTransform(
                  liveMorphRect,
                  toRectBox(morphTarget.getBoundingClientRect()),
                ).from,
              }
            : { opacity: 0, transform: "translate3d(-6px, -4px, 0px) scale(0.86)" };
        animations.push(
          child.animate(
            [startFrame, { opacity: 1, transform: "translate3d(0px, 0px, 0px) scale(1)" }],
            {
              duration: itemDuration,
              delay,
              easing: MATTER_SIDEBAR_MORPH_EASE,
              fill: "backwards",
            },
          ),
        );
      } else {
        // Front-load exit for unmatched rail items (especially +N Crew overflow and separators)
        // so they clear cleanly before matched avatars/glyphs cross their position.
        const isFastClear =
          child.classList.contains("mcb-rail-more") || child.classList.contains("msr-sep");
        const exitDuration = isFastClear
          ? Math.min(48, Math.round(duration * 0.2))
          : Math.min(75, Math.round(duration * 0.3));
        let startFrame: Keyframe;
        let endTransform = "translate3d(-4px, -2px, 0px) scale(0.86)";
        if (liveState) {
          startFrame = { opacity: liveState.opacity, transform: liveState.transform };
        } else if (liveMorphRect && morphTarget) {
          // Switched from matched (flying) to unmatched (e.g., short-window Crew face reversing
          // collapse -> expand above .mts-list): keep the face anchored at its live flying rect
          // while tucking out instead of snapping back to its resting rail coordinate.
          const targetRect = toRectBox(morphTarget.getBoundingClientRect());
          const dx =
            liveMorphRect.left + liveMorphRect.width / 2 - (targetRect.left + targetRect.width / 2);
          const dy =
            liveMorphRect.top + liveMorphRect.height / 2 - (targetRect.top + targetRect.height / 2);
          const scale = targetRect.width > 0 ? liveMorphRect.width / targetRect.width : 1;
          startFrame = {
            opacity: liveMorphOpacity ?? 1,
            transform: `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0px) scale(${scale.toFixed(4)})`,
          };
          endTransform = `translate3d(${(dx - 4).toFixed(2)}px, ${(dy - 2).toFixed(2)}px, 0px) scale(${(scale * 0.86).toFixed(4)})`;
        } else {
          startFrame = { opacity: 1, transform: "translate3d(0px, 0px, 0px) scale(1)" };
        }
        animations.push(
          child.animate([startFrame, { opacity: 0, transform: endTransform }], {
            duration: exitDuration,
            easing: COLLAPSE_CONTENT_EASE,
            fill: "forwards",
          }),
        );
        // If this unmatched rail item carried a Crew ring whose collapse fade had not yet revealed
        // it (e.g., collapse@50ms -> expand), preserve its live opacity instead of popping it to 1.
        const unmatchedRing = child.querySelector<SVGElement>(".mcb-face[data-ring] .mcb-ring");
        if (unmatchedRing && liveRingOpacities.has(unmatchedRing)) {
          ringElements.add(unmatchedRing);
          const liveRingOpacity = liveRingOpacities.get(unmatchedRing)!;
          animations.push(
            unmatchedRing.animate([{ opacity: liveRingOpacity }, { opacity: 0 }], {
              duration: exitDuration,
              easing: COLLAPSE_CONTENT_EASE,
              fill: "forwards",
            }),
          );
        }
      }
      unmatchedIndex += 1;
    }

    // 9. Open-sidebar non-icon content (text labels, card surface, section headers, thread rows)
    //    and the status bar's Settings label beside the fixed-column gear.
    const navCard = timelineRoot.querySelector<HTMLElement>(".mts-nav");
    const statusLabel = wrapper.querySelector<HTMLElement>(":scope > .msb-lead .msb-t");
    let contentSample: HTMLElement | null = null;

    if (collapsing) {
      const startOpacity = liveContentOpacity ?? 1;
      const startTransform = liveContentTransform ?? "translate3d(0px, 0px, 0px)";
      const fadeDuration = Math.min(75, Math.round(duration * 0.3));

      if (navCard) {
        const startNavOpacity = liveNavCardOpacity ?? 1;
        const startNavTransform = liveNavCardTransform ?? "translate3d(0px, 0px, 0px)";
        animations.push(
          navCard.animate(
            [
              { opacity: startNavOpacity, transform: startNavTransform },
              { opacity: 0, transform: "translate3d(-6px, 0px, 0px)" },
            ],
            {
              pseudoElement: "::before",
              duration: fadeDuration,
              easing: COLLAPSE_CONTENT_EASE,
              fill: "forwards",
            },
          ),
        );
        // Animate .mts-ni children instead of .mts-nav itself so .mts-nav never creates a stacking
        // context that would lift .mts-nav::before above .msr-morph-pill.
        for (const row of navCard.querySelectorAll<HTMLElement>(":scope > .mts-ni")) {
          const rect = row.getBoundingClientRect();
          if (rect.width <= 0 || rect.height <= 0) continue;
          if (contentSample === null) contentSample = row;
          animations.push(
            row.animate(
              [
                { opacity: startOpacity, transform: startTransform },
                { opacity: 0, transform: "translate3d(-6px, 0px, 0px)" },
              ],
              {
                duration: fadeDuration,
                easing: COLLAPSE_CONTENT_EASE,
                fill: "forwards",
              },
            ),
          );
        }
      }

      for (const child of Array.from(timelineRoot.children)) {
        if (!(child instanceof HTMLElement)) continue;
        if (child === navCard || child === pillElement) continue;
        const rect = child.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) continue;
        if (contentSample === null) contentSample = child;
        animations.push(
          child.animate(
            [
              { opacity: startOpacity, transform: startTransform },
              { opacity: 0, transform: "translate3d(-6px, 0px, 0px)" },
            ],
            {
              duration: fadeDuration,
              easing: COLLAPSE_CONTENT_EASE,
              fill: "forwards",
            },
          ),
        );
      }

      if (statusLabel) {
        animations.push(
          statusLabel.animate([{ opacity: liveStatusLabelOpacity ?? 1 }, { opacity: 0 }], {
            duration: fadeDuration,
            easing: COLLAPSE_CONTENT_EASE,
            fill: "forwards",
          }),
        );
      }
    } else {
      if (navCard) {
        const startNavOpacity = liveNavCardOpacity ?? 0;
        const startNavTransform = liveNavCardTransform ?? "translate3d(0px, 0px, 0px)";
        const cardDelay = wasReversing ? 0 : Math.min(28, Math.round(duration * 0.12));
        animations.push(
          navCard.animate(
            [
              { opacity: startNavOpacity, transform: startNavTransform },
              { opacity: 1, transform: "translate3d(0px, 0px, 0px)" },
            ],
            {
              pseudoElement: "::before",
              duration: Math.max(120, Math.round(duration * 0.68)),
              delay: cardDelay,
              easing: REVEAL_EASE,
              fill: "backwards",
            },
          ),
        );
      }

      const revealTargets = collectExpandRevealTargets(
        timelineRoot,
        matchedPairs.map((pair) => pair.openEl),
      );
      const startOpacity = liveContentOpacity ?? 0;
      const startTransform = liveContentTransform ?? "translate3d(-5px, 0px, 0px)";
      const delay = wasReversing ? 0 : Math.min(45, Math.round(duration * 0.18));
      const revealDuration = Math.max(120, Math.round(duration * 0.72));
      for (const target of revealTargets) {
        if (contentSample === null) contentSample = target;
        animations.push(
          target.animate(
            [
              { opacity: startOpacity, transform: startTransform },
              { opacity: 1, transform: "translate3d(0px, 0px, 0px)" },
            ],
            {
              duration: revealDuration,
              delay,
              easing: REVEAL_EASE,
              fill: "backwards",
            },
          ),
        );
      }

      // Fade unmatched visible open-side glyphs (e.g., offscreen scrolled-rail icons or Crew faces
      // whose rail start sat outside .mts-list) in with their labels instead of popping at frame 0.
      // When reversing from a flying rail copy, wait briefly so the tucking-out rail copy clears
      // before the open copy reveals (no brief overlapping copies).
      for (const [id, openEl] of openMorphs) {
        if (matchedRailIds.has(id)) continue;
        if (!isMorphElementVisibleInOpenSidebar(openEl, timelineRoot, scrollList)) continue;
        if (revealTargets.some((target) => target === openEl || target.contains(openEl))) continue;
        const railCopyTuckingOut = wasReversing && liveSourceRects.has(id);
        const glyphRevealDelay = railCopyTuckingOut
          ? Math.min(48, Math.round(duration * 0.2))
          : delay;
        animations.push(
          openEl.animate(
            [
              {
                opacity: railCopyTuckingOut ? 0 : startOpacity,
                transform: railCopyTuckingOut ? "translate3d(-4px, 0px, 0px)" : startTransform,
              },
              { opacity: 1, transform: "translate3d(0px, 0px, 0px)" },
            ],
            {
              duration: Math.max(100, duration - glyphRevealDelay),
              delay: glyphRevealDelay,
              easing: REVEAL_EASE,
              fill: "backwards",
            },
          ),
        );
      }

      if (statusLabel) {
        animations.push(
          statusLabel.animate([{ opacity: liveStatusLabelOpacity ?? 0 }, { opacity: 1 }], {
            duration: revealDuration,
            delay,
            easing: REVEAL_EASE,
            fill: "backwards",
          }),
        );
      }
    }

    // 10. Subtle directional micro-animation on the sidebar toggle button icon.
    const triggerIcon = wrapper.querySelector<SVGElement>(
      '[data-sidebar-control] [data-slot="sidebar-trigger"] > svg',
    );
    if (triggerIcon) {
      const nudgeX = collapsing ? -1.5 : 1.5;
      animations.push(
        triggerIcon.animate(
          [
            { transform: "translate3d(0px, 0px, 0px) scale(1)", opacity: 0.74 },
            {
              transform: `translate3d(${nudgeX}px, 0px, 0px) scale(0.92)`,
              opacity: 0.94,
              offset: 0.35,
            },
            { transform: "translate3d(0px, 0px, 0px) scale(1)", opacity: 1 },
          ],
          {
            duration: Math.min(200, duration),
            easing: MATTER_SIDEBAR_MORPH_EASE,
            fill: "none",
          },
        ),
      );
    }

    const activeMorph: ActiveMorph = {
      direction: collapsing ? "collapsing" : "expanding",
      animations,
      hiddenElements,
      ringOnlyElements,
      hiddenDotElements,
      hiddenPillElements,
      pillElement,
      pillContext,
      clipContext: { fromClipRight, toClipRight, animation: clipAnimation },
      contentSample,
      navCardElement: navCard,
      statusLabelElement: statusLabel,
      railElement: rail,
      unmatchedRailElements,
      badgeElements,
      ringElements,
      cleaned: false,
    };
    activeMorphRef.current = activeMorph;

    void Promise.allSettled(animations.map((animation) => animation.finished)).then(() => {
      if (activeMorphRef.current !== activeMorph) return;
      cleanupActiveMorph(activeMorph, wrapper);
      activeMorphRef.current = null;
    });
  }, [open, railRef]);
}
