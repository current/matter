import {
  createBotMark,
  makeAppearance,
  matterBotAvatarShapeKey,
  shapeToBody,
  pointerToGaze,
  type MatterBotAvatarState,
  type BotMark,
  type Poke,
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
  poke: Poke | undefined;
}

interface TitleFace {
  mark: BotMark;
  /** What it shows, or null while it is off screen and so not moving. */
  state(): MatterBotAvatarState | null;
  celebrate(): void;
}

/** Two sims of one bot drift apart, so a chat's live row draws the frames of the title's face. */
const titleFaces = new Map<string, TitleFace>();
const liveRows = new Set<() => void>();

const RESTING_STATES: ReadonlySet<MatterBotAvatarState> = new Set(["idle", "sleeping"]);

export function registerAvatar(
  host: HTMLElement,
  canvas: HTMLElement,
  id: string,
  identity: string,
  gazeStyle: "spring" | "smooth",
  initial: Face,
) {
  const media = matchMedia("(prefers-reduced-motion: reduce)");
  const row =
    host.closest<HTMLElement>("[data-matter-bot-row], [data-matter-bot-card], button, a") ?? host;
  // The title pill shows what the bot does, but its face never plays to the pointer.
  const header = row.matches("[data-matter-bot-header]");
  const isLiveRow = !header && host.closest("[data-matter-bot-typing]") !== null;
  let leader: TitleFace | null = null;
  let nextPoke: Poke = "spin";
  let face = initial;
  let visible = false;
  let offscreen = false;
  let hovered = row.matches(":hover");
  let focused = row.matches(":focus-visible");
  let attentive = false;
  let state = face.state;
  let liveState = state;
  let celebration = 0;
  let transition = 0;
  let gazeFrame = 0;
  const pointer = { x: 0, y: 0 };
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
  const active = () => visible && !document.hidden && !media.matches && !face.still;

  function followPointer() {
    gazeFrame = 0;
    const [x, y] = pointerToGaze(host.getBoundingClientRect(), pointer);
    mark.gaze([x * 0.4, y * 0.4]);
  }
  function attention() {
    const next = active() && !header && state === "idle" && (hovered || focused);
    if ((!next || !hovered) && gazeFrame) {
      cancelAnimationFrame(gazeFrame);
      gazeFrame = 0;
    }
    // The engine's own rest pose is tilted in 3D. A centered gaze springs it upright.
    if (next && (!attentive || !hovered)) mark.gaze([0, 0]);
    if (!next && attentive) mark.gaze(null);
    attentive = next;
    host.toggleAttribute("data-attentive", attentive);
    mark.update({ isEmphasized: attentive || (active() && face.isEmphasized) });
  }
  function followTitle() {
    const title = titleFaces.get(identity);
    leader = title && !offscreen && title.state() === face.state ? title : null;
    mark.follow(leader?.mark ?? null);
    mark.setVisible(!leader && visible && !document.hidden);
  }
  function sync() {
    const isActive = active();
    host.dataset.state = state;
    host.toggleAttribute("data-paused", !isActive);
    if (!isActive) delete host.dataset.poke;
    if (isLiveRow) followTitle();
    else mark.setVisible(visible && !document.hidden);
    mark.update({
      isStatic: face.still || media.matches,
      state,
      isPlaying: isActive && !RESTING_STATES.has(state),
    });
    attention();
    if (header) for (const follow of liveRows) follow();
  }
  function change(next: MatterBotAvatarState) {
    clearTimeout(transition);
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
    visible = entries.at(-1)?.isIntersecting ?? false;
    offscreen = !visible;
    sync();
  });
  observer.observe(host);
  media.addEventListener("change", sync, { signal });
  document.addEventListener("visibilitychange", sync, { signal });
  row.addEventListener(
    "click",
    () => {
      if (!active() || header) return;
      if (face.poke) mark.poke(face.poke);
      else {
        host.dataset.poke = nextPoke;
        nextPoke = nextPoke === "spin" ? "bounce" : nextPoke === "bounce" ? "nod" : "spin";
      }
      if (state === "idle") mark.blink();
    },
    { signal },
  );
  host.addEventListener("dblclick", () => (leader ?? { celebrate }).celebrate(), { signal });
  row.addEventListener(
    "pointerenter",
    () => {
      hovered = true;
      attention();
    },
    { signal },
  );
  row.addEventListener(
    "pointermove",
    (event) => {
      if (!hovered || !attentive || event.pointerType === "touch") return;
      pointer.x = event.clientX;
      pointer.y = event.clientY;
      if (!gazeFrame) gazeFrame = requestAnimationFrame(followPointer);
    },
    { signal, passive: true },
  );
  function leave() {
    hovered = false;
    attention();
  }
  row.addEventListener("pointerleave", leave, { signal });
  row.addEventListener("pointercancel", leave, { signal });
  row.addEventListener(
    "focusin",
    (event) => {
      focused = event.target instanceof Element && event.target.matches(":focus-visible");
      attention();
    },
    { signal },
  );
  row.addEventListener(
    "focusout",
    () => {
      focused = false;
      attention();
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
  const title: TitleFace = {
    mark,
    state: () => (offscreen ? null : face.state),
    celebrate,
  };
  if (header) titleFaces.set(identity, title);
  if (isLiveRow) liveRows.add(followTitle);
  change(state);
  return {
    update(next: Face) {
      const prev = face;
      face = next;
      const isActive = active();
      const patch: Parameters<typeof mark.update>[0] = {};
      if (prev.size !== next.size) patch.size = next.size;
      if (prev.ink !== next.ink) patch.appearance = makeAppearance(next.ink);
      if (prev.shape !== next.shape) patch.body = shapeToBody(matterBotAvatarShapeKey(next.shape));
      if (prev.isEmphasized !== next.isEmphasized) attention();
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
      if (gazeFrame) cancelAnimationFrame(gazeFrame);
      events.abort();
      observer.disconnect();
      liveRows.delete(followTitle);
      mark.follow(null);
      detach();
      if (titleFaces.get(identity) === title) {
        titleFaces.delete(identity);
        for (const follow of liveRows) follow();
      }
      clearTimeout(transition);
      clearTimeout(celebration);
    },
  };
}
