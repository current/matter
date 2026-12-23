import { observeResize } from "../../lib/observeResize";

const SPRING_STIFFNESS = 560;
const SPRING_DAMPING = 38;
const MAX_STEP_DT = 1 / 120;
const MAX_FRAME_DT = 0.05;
const LARGE_JUMP_PX = 200;
const STRETCH_VELOCITY_SCALE = 0.022;
const MAX_STRETCH_PX = 16;
const POSITION_EPSILON = 0.08;
const RADIUS_EPSILON = 0.05;
const VELOCITY_EPSILON = 0.5;

const HOVER_TARGET_SELECTOR = [
  "[data-matter-live-active] button[data-matter-live-toggle]",
  '[data-matter-live-active] [data-matter-live-item]:not([data-needs]):not([data-presence="exit"]) [data-matter-live-line-main]',
].join(", ");

interface PillGeometry {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly tl: number;
  readonly tr: number;
  readonly br: number;
  readonly bl: number;
}

interface SpringChannel {
  value: number;
  velocity: number;
  target: number;
}

interface PillSpringState {
  x: SpringChannel;
  y: SpringChannel;
  width: SpringChannel;
  height: SpringChannel;
  tl: SpringChannel;
  tr: SpringChannel;
  br: SpringChannel;
  bl: SpringChannel;
}

function makeChannel(initial = 0): SpringChannel {
  return { value: initial, velocity: 0, target: initial };
}

function createSpringState(): PillSpringState {
  return {
    x: makeChannel(),
    y: makeChannel(),
    width: makeChannel(),
    height: makeChannel(),
    tl: makeChannel(),
    tr: makeChannel(),
    br: makeChannel(),
    bl: makeChannel(),
  };
}

function snapChannel(channel: SpringChannel, next: number): void {
  channel.value = next;
  channel.target = next;
  channel.velocity = 0;
}

function snapState(state: PillSpringState, geom: PillGeometry): void {
  snapChannel(state.x, geom.x);
  snapChannel(state.y, geom.y);
  snapChannel(state.width, geom.width);
  snapChannel(state.height, geom.height);
  snapChannel(state.tl, geom.tl);
  snapChannel(state.tr, geom.tr);
  snapChannel(state.br, geom.br);
  snapChannel(state.bl, geom.bl);
}

function setStateTarget(state: PillSpringState, geom: PillGeometry): void {
  state.x.target = geom.x;
  state.y.target = geom.y;
  state.width.target = geom.width;
  state.height.target = geom.height;
  state.tl.target = geom.tl;
  state.tr.target = geom.tr;
  state.br.target = geom.br;
  state.bl.target = geom.bl;
}

function stepChannel(channel: SpringChannel, dt: number): void {
  let remaining = dt;
  while (remaining > 0) {
    const step = remaining > MAX_STEP_DT ? MAX_STEP_DT : remaining;
    const force = (channel.target - channel.value) * SPRING_STIFFNESS;
    const damping = channel.velocity * SPRING_DAMPING;
    channel.velocity += (force - damping) * step;
    channel.value += channel.velocity * step;
    remaining -= step;
  }
}

function isChannelSettled(channel: SpringChannel, epsilon: number): boolean {
  return (
    Math.abs(channel.target - channel.value) <= epsilon &&
    Math.abs(channel.velocity) <= VELOCITY_EPSILON
  );
}

function isStateSettled(state: PillSpringState): boolean {
  return (
    isChannelSettled(state.x, POSITION_EPSILON) &&
    isChannelSettled(state.y, POSITION_EPSILON) &&
    isChannelSettled(state.width, POSITION_EPSILON) &&
    isChannelSettled(state.height, POSITION_EPSILON) &&
    isChannelSettled(state.tl, RADIUS_EPSILON) &&
    isChannelSettled(state.tr, RADIUS_EPSILON) &&
    isChannelSettled(state.br, RADIUS_EPSILON) &&
    isChannelSettled(state.bl, RADIUS_EPSILON)
  );
}

function parsePx(value: string): number {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function isElementLike(node: EventTarget | null): node is Element {
  return node !== null && typeof (node as { closest?: unknown }).closest === "function";
}

function resolveHoverTarget(node: EventTarget | null, container: HTMLElement): HTMLElement | null {
  if (!isElementLike(node)) return null;
  const match = node.closest<HTMLElement>(HOVER_TARGET_SELECTOR);
  if (match === null || !container.contains(match) || match.closest("[inert]") !== null) {
    return null;
  }
  return match;
}

function measureTarget(
  target: HTMLElement,
  container: HTMLElement,
  win: Window,
): PillGeometry | null {
  const containerRect = container.getBoundingClientRect();
  const targetRect = target.getBoundingClientRect();
  if (targetRect.width <= 0 || targetRect.height <= 0) return null;
  const scaleX =
    container.offsetWidth > 0 && containerRect.width > 0
      ? containerRect.width / container.offsetWidth
      : 1;
  const scaleY =
    container.offsetHeight > 0 && containerRect.height > 0
      ? containerRect.height / container.offsetHeight
      : 1;
  const style = win.getComputedStyle(target);
  let visibleTop = targetRect.top;
  let visibleBottom = targetRect.bottom;
  for (let el = target.parentElement; el !== null && el !== container; el = el.parentElement) {
    if (el.scrollHeight <= el.clientHeight + 1) continue;
    const overflowY = win.getComputedStyle(el).overflowY;
    if (
      overflowY === "auto" ||
      overflowY === "scroll" ||
      overflowY === "hidden" ||
      overflowY === "clip"
    ) {
      const clipRect = el.getBoundingClientRect();
      visibleTop = Math.max(visibleTop, clipRect.top);
      visibleBottom = Math.min(visibleBottom, clipRect.bottom);
    }
  }
  const clippedHeight = visibleBottom - visibleTop;
  if (clippedHeight <= 0) return null;
  return {
    x:
      (targetRect.left - containerRect.left) / scaleX - container.clientLeft + container.scrollLeft,
    y: (visibleTop - containerRect.top) / scaleY - container.clientTop + container.scrollTop,
    width: targetRect.width / scaleX,
    height: clippedHeight / scaleY,
    tl: parsePx(style.borderTopLeftRadius),
    tr: parsePx(style.borderTopRightRadius),
    br: parsePx(style.borderBottomRightRadius),
    bl: parsePx(style.borderBottomLeftRadius),
  };
}

function applyExactGeometry(pill: HTMLElement, geom: PillGeometry): void {
  pill.style.transform = `translate(${geom.x}px, ${geom.y}px)`;
  pill.style.width = `${geom.width}px`;
  pill.style.height = `${geom.height}px`;
  pill.style.borderRadius = `${geom.tl}px ${geom.tr}px ${geom.br}px ${geom.bl}px`;
}

function applySpringGeometry(
  pill: HTMLElement,
  state: PillSpringState,
  container: HTMLElement,
): void {
  const stretch = Math.min(MAX_STRETCH_PX, Math.abs(state.y.velocity) * STRETCH_VELOCITY_SCALE);
  const minTop = Math.min(0, state.y.target);
  const maxBottom = Math.max(
    container.scrollHeight,
    container.clientHeight,
    state.y.target + state.height.target,
  );
  const clampedTop = Math.max(minTop, state.y.value - stretch * 0.5);
  const clampedBottom = Math.min(maxBottom, state.y.value + state.height.value + stretch * 0.5);
  const renderHeight = Math.max(0, clampedBottom - clampedTop);
  const tl = Math.max(0, state.tl.value);
  const tr = Math.max(0, state.tr.value);
  const br = Math.max(0, state.br.value);
  const bl = Math.max(0, state.bl.value);
  pill.style.transform = `translate(${state.x.value.toFixed(2)}px, ${clampedTop.toFixed(2)}px)`;
  pill.style.width = `${Math.max(0, state.width.value).toFixed(2)}px`;
  pill.style.height = `${renderHeight.toFixed(2)}px`;
  pill.style.borderRadius = `${tl.toFixed(2)}px ${tr.toFixed(2)}px ${br.toFixed(2)}px ${bl.toFixed(2)}px`;
}

function isClippedOutOfScrollAncestor(target: HTMLElement, scrollEl: HTMLElement): boolean {
  if (scrollEl === target || !scrollEl.contains(target)) return false;
  const scrollRect = scrollEl.getBoundingClientRect();
  const targetRect = target.getBoundingClientRect();
  return targetRect.bottom <= scrollRect.top + 1 || targetRect.top >= scrollRect.bottom - 1;
}

/**
 * Ref callback that drives the shared spring-animated hover highlight inside `[data-matter-whisper-row]`.
 * Measures each hovered row's exact computed corner radii and bounds so concentric shelf corners stay 1:1,
 * stops its rAF loop completely at rest, and yields to static CSS `:hover` under reduced motion.
 */
export function attachMatterWhisperHoverGlide(
  container: HTMLDivElement | null,
): (() => void) | undefined {
  if (container === null) return undefined;
  const pill = container.querySelector<HTMLElement>(":scope > [data-matter-whisper-hover-pill]");
  const win = container.ownerDocument.defaultView;
  if (pill === null || win === null) return undefined;

  const reducedMotionQuery =
    typeof win.matchMedia === "function"
      ? win.matchMedia("(prefers-reduced-motion: reduce)")
      : null;
  let reducedMotion = reducedMotionQuery?.matches ?? false;
  let activeTarget: HTMLElement | null = null;
  let visible = false;
  let rafId: number | null = null;
  let lastFrameTime: number | null = null;
  let lastClientX: number | null = null;
  let lastClientY: number | null = null;
  const state = createSpringState();

  const stopLoop = () => {
    if (rafId !== null) {
      win.cancelAnimationFrame(rafId);
      rafId = null;
    }
    lastFrameTime = null;
    delete pill.dataset.gliding;
  };

  let mutationObserver: MutationObserver | null = null;
  let stopResizeObserver: (() => void) | null = null;

  const stopObservers = () => {
    mutationObserver?.disconnect();
    stopResizeObserver?.();
    stopResizeObserver = null;
  };

  const hide = () => {
    stopLoop();
    stopObservers();
    activeTarget = null;
    visible = false;
    delete pill.dataset.visible;
    delete container.dataset.hoverGlide;
  };

  const syncActiveTarget = () => {
    if (!visible || activeTarget === null) return;
    // Rows that open, close or scroll move others under a resting pointer.
    if (lastClientX !== null && lastClientY !== null) {
      const hit = container.ownerDocument.elementFromPoint(lastClientX, lastClientY);
      const under = resolveHoverTarget(hit, container);
      if (under !== null && under !== activeTarget) {
        activateTarget(under, true);
        return;
      }
    }
    if (
      !activeTarget.isConnected ||
      !activeTarget.matches(HOVER_TARGET_SELECTOR) ||
      activeTarget.closest("[inert]") !== null
    ) {
      hide();
      return;
    }
    const geom = measureTarget(activeTarget, container, win);
    if (geom === null) {
      hide();
      return;
    }
    if (rafId !== null) {
      state.y.value += geom.y - state.y.target;
      setStateTarget(state, geom);
    } else {
      snapState(state, geom);
      applyExactGeometry(pill, geom);
    }
  };

  const startObservers = () => {
    if (mutationObserver === null && typeof MutationObserver !== "undefined") {
      mutationObserver = new MutationObserver(syncActiveTarget);
    }
    mutationObserver?.observe(container, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-expanded", "data-presence", "data-needs"],
    });
    if (stopResizeObserver === null) {
      // Inside a full scroller, rows grow the content without resizing the container.
      const contents = container.querySelectorAll(
        "[data-matter-live-active] [data-matter-live-scroll-content]",
      );
      stopResizeObserver = observeResize([container, ...contents], syncActiveTarget);
    }
  };

  const tick = (now: number) => {
    rafId = null;
    if (!visible) {
      lastFrameTime = null;
      delete pill.dataset.gliding;
      return;
    }
    const dt =
      lastFrameTime === null
        ? 1 / 60
        : Math.min(MAX_FRAME_DT, Math.max(0, (now - lastFrameTime) / 1000));
    lastFrameTime = now;
    if (dt > 0) {
      stepChannel(state.x, dt);
      stepChannel(state.y, dt);
      stepChannel(state.width, dt);
      stepChannel(state.height, dt);
      stepChannel(state.tl, dt);
      stepChannel(state.tr, dt);
      stepChannel(state.br, dt);
      stepChannel(state.bl, dt);
    }
    if (isStateSettled(state)) {
      const settled: PillGeometry = {
        x: state.x.target,
        y: state.y.target,
        width: state.width.target,
        height: state.height.target,
        tl: state.tl.target,
        tr: state.tr.target,
        br: state.br.target,
        bl: state.bl.target,
      };
      snapState(state, settled);
      applyExactGeometry(pill, settled);
      lastFrameTime = null;
      delete pill.dataset.gliding;
      return;
    }
    applySpringGeometry(pill, state, container);
    rafId = win.requestAnimationFrame(tick);
  };

  const startLoop = () => {
    pill.dataset.gliding = "true";
    if (rafId !== null) return;
    lastFrameTime = null;
    rafId = win.requestAnimationFrame(tick);
  };

  const snapAndReveal = (geom: PillGeometry, restartFade: boolean) => {
    stopLoop();
    if (restartFade) {
      delete pill.dataset.visible;
      void pill.offsetWidth;
    }
    snapState(state, geom);
    applyExactGeometry(pill, geom);
    container.dataset.hoverGlide = "active";
    visible = true;
    pill.dataset.visible = "true";
    startObservers();
  };

  const activateTarget = (target: HTMLElement, forceSnap = false) => {
    const geom = measureTarget(target, container, win);
    if (geom === null) {
      hide();
      return;
    }
    activeTarget = target;
    if (!visible) {
      snapAndReveal(geom, false);
      return;
    }
    if (forceSnap) {
      snapAndReveal(geom, false);
      return;
    }
    const distance = Math.hypot(geom.x - state.x.value, geom.y - state.y.value);
    if (distance > LARGE_JUMP_PX) {
      snapAndReveal(geom, true);
      return;
    }
    setStateTarget(state, geom);
    container.dataset.hoverGlide = "active";
    pill.dataset.visible = "true";
    if (isStateSettled(state)) {
      stopLoop();
      snapState(state, geom);
      applyExactGeometry(pill, geom);
      return;
    }
    startLoop();
  };

  const handlePointer = (event: PointerEvent) => {
    if (reducedMotion || event.pointerType === "touch") return;
    if (event.clientX !== 0 || event.clientY !== 0) {
      lastClientX = event.clientX;
      lastClientY = event.clientY;
    }
    const target = resolveHoverTarget(event.target, container);
    if (target === null) {
      if (visible) hide();
      return;
    }
    if (target === activeTarget && visible) {
      const geom = measureTarget(target, container, win);
      if (geom === null) {
        hide();
        return;
      }
      if (
        Math.abs(geom.x - state.x.target) > POSITION_EPSILON ||
        Math.abs(geom.y - state.y.target) > POSITION_EPSILON ||
        Math.abs(geom.width - state.width.target) > POSITION_EPSILON ||
        Math.abs(geom.height - state.height.target) > POSITION_EPSILON ||
        Math.abs(geom.tl - state.tl.target) > RADIUS_EPSILON ||
        Math.abs(geom.tr - state.tr.target) > RADIUS_EPSILON ||
        Math.abs(geom.br - state.br.target) > RADIUS_EPSILON ||
        Math.abs(geom.bl - state.bl.target) > RADIUS_EPSILON
      ) {
        activateTarget(target, true);
      }
      return;
    }
    activateTarget(target);
  };

  const handleLeave = () => {
    lastClientX = null;
    lastClientY = null;
    if (visible) hide();
  };

  const handleScroll = (event: Event) => {
    if (reducedMotion || !visible || activeTarget === null) return;
    const scrollEl = isElementLike(event.target) ? (event.target as HTMLElement) : null;
    if (lastClientX !== null && lastClientY !== null) {
      const hit = container.ownerDocument.elementFromPoint(lastClientX, lastClientY);
      const nextTarget = resolveHoverTarget(hit, container);
      if (nextTarget === null) {
        hide();
        return;
      }
      activateTarget(nextTarget, true);
      return;
    }
    if (scrollEl !== null && isClippedOutOfScrollAncestor(activeTarget, scrollEl)) {
      hide();
      return;
    }
    activateTarget(activeTarget, true);
  };

  const handleReducedMotionChange = (event: MediaQueryListEvent) => {
    reducedMotion = event.matches;
    if (reducedMotion) hide();
  };

  container.addEventListener("pointerover", handlePointer);
  container.addEventListener("pointermove", handlePointer);
  container.addEventListener("pointerleave", handleLeave);
  container.addEventListener("pointercancel", handleLeave);
  container.addEventListener("scroll", handleScroll, { capture: true, passive: true });
  container.addEventListener("animationend", syncActiveTarget);
  reducedMotionQuery?.addEventListener("change", handleReducedMotionChange);

  return () => {
    hide();
    container.removeEventListener("pointerover", handlePointer);
    container.removeEventListener("pointermove", handlePointer);
    container.removeEventListener("pointerleave", handleLeave);
    container.removeEventListener("pointercancel", handleLeave);
    container.removeEventListener("scroll", handleScroll, { capture: true });
    container.removeEventListener("animationend", syncActiveTarget);
    reducedMotionQuery?.removeEventListener("change", handleReducedMotionChange);
  };
}
