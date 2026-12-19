import {
  createBotMark,
  makeAppearance,
  matterBotAvatarShapeKey,
  shapeToBody,
  pointerToGaze,
  type MatterBotAvatarState,
  type Poke,
  type Gaze,
} from "@t3tools/client-runtime/matter/bot-avatar";

export function celebrateBot(identity: string) {
  window.dispatchEvent(new CustomEvent("mattr:bot-published", { detail: identity }));
}

interface Face {
  shape: number;
  ink: string;
  state: MatterBotAvatarState;
  size: number;
  still: boolean;
  isEmphasized: boolean;
  spinSignal: number;
  celebrateSignal: number;
  poke: Poke;
}

interface PointerTarget {
  invalidateRect(): void;
  onPointer(point: { x: number; y: number }, now: number): void;
}

const RESTING_STATES: ReadonlySet<MatterBotAvatarState> = new Set(["idle", "sleeping"]);
const pointerTargets = new Set<PointerTarget>();
let pointerListeners: AbortController | null = null;
let pointerRaf = 0;
let lastPointerDispatch = -Infinity;
let pendingPointer: { x: number; y: number } | null = null;

function flushPointer(point: { x: number; y: number }) {
  const now = performance.now();
  lastPointerDispatch = now;
  for (const target of pointerTargets) target.onPointer(point, now);
}

function invalidateAllRects() {
  for (const target of pointerTargets) target.invalidateRect();
}

function attachPointerListeners() {
  if (pointerListeners) return;
  pointerListeners = new AbortController();
  const { signal } = pointerListeners;
  window.addEventListener(
    "pointermove",
    (event) => {
      const point = { x: event.clientX, y: event.clientY };
      const now = performance.now();
      if (pointerRaf === 0 || now - lastPointerDispatch >= 32) {
        pendingPointer = null;
        flushPointer(point);
        if (pointerRaf === 0) {
          pointerRaf = requestAnimationFrame(() => {
            pointerRaf = 0;
            const next = pendingPointer;
            pendingPointer = null;
            if (next) flushPointer(next);
          });
        }
      } else {
        pendingPointer = point;
      }
    },
    { signal, passive: true },
  );
  window.addEventListener("scroll", invalidateAllRects, { signal, passive: true, capture: true });
  window.addEventListener("resize", invalidateAllRects, { signal, passive: true });
}

function detachPointerListeners() {
  if (pointerTargets.size > 0 || !pointerListeners) return;
  pointerListeners.abort();
  pointerListeners = null;
  if (pointerRaf) {
    cancelAnimationFrame(pointerRaf);
    pointerRaf = 0;
  }
  pendingPointer = null;
  lastPointerDispatch = -Infinity;
}

export function registerAvatar(
  host: HTMLElement,
  canvas: HTMLElement,
  id: string,
  identity: string,
  gazeStyle: "spring" | "smooth",
  initial: Face,
) {
  const media = matchMedia("(prefers-reduced-motion: reduce)");
  const row = host.closest("[data-matter-bot-row], button, a") ?? host;
  let face = initial;
  let visible = false;
  let hovered = false;
  let gazing = false;
  let state = face.state;
  let liveState = state;
  let celebration = 0;
  let cachedRect: DOMRect | null = null;
  let rectAt = -Infinity;
  const mark = createBotMark({
    id,
    seed: identity,
    gazeStyle,
    state,
    size: face.size,
    body: shapeToBody(matterBotAvatarShapeKey(face.shape)),
    appearance: makeAppearance(face.ink),
    isPlaying: false,
    isStatic: face.still || media.matches,
    isEmphasized: face.isEmphasized,
    isVisible: false,
    maxFrameRate: 30,
  });
  const detach = mark.attach({ host, canvas });
  const events = new AbortController();
  const { signal } = events;
  let blink = 0,
    transition = 0,
    reset = 0,
    center = 0,
    typingUntil = 0,
    lastPerk = -Infinity;
  const active = () => visible && !document.hidden && !media.matches && !face.still;
  function getRect(now = performance.now()) {
    if (!cachedRect || now - rectAt >= 400) {
      cachedRect = host.getBoundingClientRect();
      rectAt = now;
    }
    return cachedRect;
  }
  function scheduleBlink() {
    clearTimeout(blink);
    if (active() && state === "idle")
      blink = window.setTimeout(
        () => {
          if (active() && state === "idle") mark.blink();
          scheduleBlink();
        },
        2800 + Math.random() * 3700,
      );
  }
  function gaze(point: Gaze, ms: number) {
    gazing = true;
    mark.gaze(point);
    clearTimeout(center);
    center = window.setTimeout(() => {
      center = 0;
      gazing = false;
      mark.gaze(null);
    }, ms);
  }
  const pointerTarget: PointerTarget = {
    invalidateRect() {
      cachedRect = null;
    },
    onPointer(point, now) {
      if (!active() || state === "sleeping" || now < typingUntil) return;
      gaze(pointerToGaze(getRect(now), point), 1800);
    },
  };
  function sync() {
    const isActive = active();
    host.dataset.state = state;
    host.toggleAttribute("data-paused", !isActive);
    mark.setVisible(visible && !document.hidden);
    // Resting states stay at isPlaying: false so bot-engine's gesture loop wakes on gaze/hover/poke/blink
    // (full 3D gaze is suppressed while a clip plays) and auto-settles back to 0 rAF when untouched.
    mark.update({
      isStatic: face.still || media.matches,
      state,
      isPlaying: isActive && !RESTING_STATES.has(state),
      isEmphasized: isActive && (face.isEmphasized || hovered),
    });
    if (isActive) {
      pointerTargets.add(pointerTarget);
      attachPointerListeners();
    } else {
      pointerTargets.delete(pointerTarget);
      detachPointerListeners();
      clearTimeout(center);
      center = 0;
      if (gazing) {
        gazing = false;
        mark.gaze(null);
      }
    }
    scheduleBlink();
  }
  function change(next: MatterBotAvatarState) {
    clearTimeout(transition);
    if (reset) {
      clearTimeout(reset);
      reset = 0;
      mark.setExpression(null);
    }
    liveState = next;
    if (!celebration) state = next;
    sync();
    const delay =
      next === "blocked"
        ? 120000
        : next === "waking"
          ? 1600
          : next === "finished" || next === "failed"
            ? 8000
            : 0;
    if (delay)
      transition = window.setTimeout(() => change(next === "blocked" ? "drowsy" : "idle"), delay);
  }
  function express(expression: "happy" | "surprised", duration = 600) {
    mark.setExpression(expression);
    clearTimeout(reset);
    reset = window.setTimeout(() => {
      reset = 0;
      mark.setExpression(null);
    }, duration);
  }
  function celebrate() {
    if (!active()) return;
    clearTimeout(celebration);
    celebration = window.setTimeout(() => {
      celebration = 0;
      state = liveState;
      sync();
    }, 2200);
    state = "happy";
    sync();
    mark.poke("spin", { turns: 2 });
    mark.poke("bounce");
  }
  const observer = new IntersectionObserver((entries) => {
    cachedRect = null;
    visible = entries.at(-1)?.isIntersecting ?? false;
    sync();
  });
  observer.observe(host);
  media.addEventListener("change", sync, { signal });
  document.addEventListener("visibilitychange", sync, { signal });
  row.addEventListener(
    "click",
    () => {
      if (active()) mark.poke(face.poke);
    },
    { signal },
  );
  host.addEventListener("dblclick", celebrate, { signal });
  row.addEventListener(
    "pointerenter",
    () => {
      hovered = true;
      if (!active()) return;
      mark.update({ isEmphasized: true });
      if (state === "idle") {
        mark.poke("bounce");
        express("surprised", 500);
      }
    },
    { signal },
  );
  row.addEventListener(
    "pointerleave",
    () => {
      hovered = false;
      if (active()) mark.update({ isEmphasized: face.isEmphasized });
    },
    { signal },
  );
  window.addEventListener(
    "mattr:bot-published",
    (event) => {
      if (event instanceof CustomEvent && event.detail === identity) celebrate();
    },
    { signal },
  );
  if (host.closest("[data-matter-bot-header]")) {
    const composer = (e: Event) =>
      active() && e.target instanceof Element && e.target.closest("[data-chat-composer-form]");
    document.addEventListener(
      "input",
      (e) => {
        if (!composer(e) || !(e.target instanceof Element)) return;
        const field = e.target.getBoundingClientRect();
        const [x] = pointerToGaze(getRect(), {
          x: field.left + field.width * 0.3,
          y: field.top,
        });
        typingUntil = performance.now() + 1200;
        gaze([x, -0.2], 1200);
      },
      { signal, capture: true },
    );
    document.addEventListener(
      "pointerover",
      (e) => {
        if (composer(e) && state === "idle" && performance.now() - lastPerk >= 1500) {
          lastPerk = performance.now();
          express("surprised");
        }
      },
      { signal },
    );
    document.addEventListener(
      "submit",
      (e) => {
        if (composer(e)) {
          mark.poke("nod");
          express("happy");
        }
      },
      { signal, capture: true },
    );
  }
  change(state);
  return {
    update(next: Face) {
      const prev = face;
      face = next;
      const isActive = active();
      const patch: Parameters<typeof mark.update>[0] = {};
      if (prev.size !== next.size) {
        patch.size = next.size;
        cachedRect = null;
      }
      if (prev.ink !== next.ink) patch.appearance = makeAppearance(next.ink);
      if (prev.shape !== next.shape) patch.body = shapeToBody(matterBotAvatarShapeKey(next.shape));
      if (prev.isEmphasized !== next.isEmphasized) {
        patch.isEmphasized = isActive && (next.isEmphasized || hovered);
      }
      if (Object.keys(patch).length > 0) mark.update(patch);
      if (prev.state !== next.state) {
        change(next.state === "idle" && prev.state === "sleeping" ? "waking" : next.state);
      } else if (prev.still !== next.still) {
        sync();
      } else if (prev.shape !== next.shape && isActive && state === "idle") {
        mark.poke("bounce");
      }
      if (isActive && next.spinSignal !== prev.spinSignal) mark.poke("spin");
      if (next.celebrateSignal !== prev.celebrateSignal) celebrate();
    },
    dispose() {
      pointerTargets.delete(pointerTarget);
      detachPointerListeners();
      events.abort();
      observer.disconnect();
      detach();
      [blink, transition, reset, celebration, center].forEach((n) => clearTimeout(n));
    },
  };
}
