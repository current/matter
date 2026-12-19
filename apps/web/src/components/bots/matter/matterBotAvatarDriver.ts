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

export function registerAvatar(
  host: HTMLElement,
  canvas: HTMLElement,
  id: string,
  identity: string,
  gazeStyle: "spring" | "smooth",
  initial: Face,
) {
  const media = matchMedia("(prefers-reduced-motion: reduce)");
  let face = initial;
  let visible = false;
  let state = face.state;
  let liveState = state;
  let celebration = 0;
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
    settle = 0,
    transition = 0,
    reset = 0,
    center = 0,
    typingUntil = 0,
    lastPerk = -Infinity;
  const active = () => visible && !document.hidden && !media.matches && !face.still;
  function scheduleBlink() {
    clearTimeout(blink);
    if (active() && state === "idle")
      blink = window.setTimeout(
        () => {
          mark.blink();
          scheduleBlink();
        },
        2800 + Math.random() * 3700,
      );
  }
  function sync() {
    host.dataset.state = state;
    host.toggleAttribute("data-paused", !active());
    mark.setVisible(visible && !document.hidden);
    mark.update({ isStatic: face.still || media.matches, state, isPlaying: active() });
    clearTimeout(settle);
    if (state === "idle" || state === "sleeping")
      settle = window.setTimeout(() => mark.setPlaying(false), media.matches ? 1 : 1400);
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
  function gaze(point: Gaze, ms: number) {
    mark.gaze(point);
    clearTimeout(center);
    center = window.setTimeout(() => mark.gaze(null), ms);
  }
  const observer = new IntersectionObserver((entries) => {
    visible = entries.at(-1)?.isIntersecting ?? false;
    sync();
  });
  observer.observe(host);
  media.addEventListener("change", sync, { signal });
  document.addEventListener("visibilitychange", sync, { signal });
  host.addEventListener(
    "click",
    () => {
      if (active()) mark.poke(face.poke);
    },
    { signal },
  );
  host.addEventListener("dblclick", celebrate, { signal });
  host.addEventListener(
    "pointerenter",
    () => {
      if (active() && state === "idle") express("surprised");
    },
    { signal },
  );
  if (!initial.still) {
    window.addEventListener(
      "mattr:bot-published",
      (event) => {
        if (event instanceof CustomEvent && event.detail === identity) celebrate();
      },
      { signal },
    );
    window.addEventListener(
      "pointermove",
      (event) => {
        if (!active() || state === "sleeping" || performance.now() < typingUntil) return;
        gaze(
          pointerToGaze(host.getBoundingClientRect(), { x: event.clientX, y: event.clientY }),
          2500,
        );
      },
      { signal, passive: true },
    );
    const composer = (e: Event) =>
      active() &&
      host.closest("[data-matter-bot-header]") &&
      e.target instanceof Element &&
      e.target.closest("[data-chat-composer-form]");
    document.addEventListener(
      "input",
      (e) => {
        if (!composer(e) || !(e.target instanceof Element)) return;
        const field = e.target.getBoundingClientRect();
        const [x] = pointerToGaze(host.getBoundingClientRect(), {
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
      mark.update({
        size: face.size,
        isEmphasized: face.isEmphasized,
        ...(prev.ink !== face.ink ? { appearance: makeAppearance(face.ink) } : {}),
        body: shapeToBody(matterBotAvatarShapeKey(face.shape)),
      });
      if (prev.state !== next.state)
        change(next.state === "idle" && prev.state === "sleeping" ? "waking" : next.state);
      else if (prev.shape !== next.shape || prev.still !== next.still) sync();
      if (active() && next.spinSignal !== prev.spinSignal) mark.poke("spin");
      if (next.celebrateSignal !== prev.celebrateSignal) celebrate();
    },
    dispose() {
      events.abort();
      observer.disconnect();
      detach();
      [blink, settle, transition, reset, celebration, center].forEach((n) => clearTimeout(n));
    },
  };
}
