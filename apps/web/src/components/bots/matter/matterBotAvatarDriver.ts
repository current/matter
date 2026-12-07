import {
  MATTER_BOT_AVATAR_CENTER,
  MATTER_BOT_AVATAR_EYES,
  MATTER_BOT_AVATAR_HOP_MS,
  MATTER_BOT_AVATAR_LOOK_RADIUS,
  MATTER_BOT_AVATAR_STEP_MS,
  MATTER_BOT_AVATAR_STILL_MAX_SIZE,
  matterBotAvatarBodyOrigin,
  matterBotAvatarFrame,
  matterBotAvatarRuns,
  matterBotAvatarSharedTimeMs,
  type MatterBotAvatarFrame,
  type MatterBotAvatarState,
  type MatterBotAvatarTraits,
} from "@t3tools/client-runtime/matter/bot-avatar";

import { observeVisibleAnimation } from "../../../lib/visibleAnimation";

export interface AvatarEntry {
  readonly svg: SVGSVGElement;
  readonly body: SVGGElement;
  readonly eyes: SVGGElement;
  state: MatterBotAvatarState;
  traits: MatterBotAvatarTraits;
  size: number;
  still: boolean;
  onScreen: boolean;
  wokeAtMs: number;
  hopStartMs: number | null;
  look: { x: number; y: number } | undefined;
  drawn: "still" | "moving" | null;
}

const entries = new Set<AvatarEntry>();
let frame: number | null = null;
let lastStepMs = 0;
let pointer: { x: number; y: number } | null = null;
let pointerDirty = false;
let pointerListening = false;

function hopProgress(entry: AvatarEntry, now: number): number | undefined {
  if (entry.hopStartMs === null) return undefined;
  const progress = (now - entry.hopStartMs) / MATTER_BOT_AVATAR_HOP_MS;
  if (progress >= 1) {
    entry.hopStartMs = null;
    return undefined;
  }
  return progress;
}

function runs(entry: AvatarEntry, now: number): boolean {
  return (
    !entry.still &&
    matterBotAvatarRuns({
      state: entry.state,
      size: entry.size,
      onScreen: entry.onScreen,
      reducedMotion: false,
      nowMs: now,
      wokeAtMs: entry.wokeAtMs,
      hopping: entry.hopStartMs !== null,
    })
  );
}

function apply(entry: AvatarEntry, value: MatterBotAvatarFrame) {
  const origin = matterBotAvatarBodyOrigin(value);
  entry.body.setAttribute(
    "transform",
    `translate(${origin.x + value.bodyX} ${origin.y + value.bodyY}) rotate(${value.bodyRotate}) scale(${value.bodyScaleX} ${value.bodyScaleY}) translate(${-origin.x} ${-origin.y})`,
  );
  const cx = MATTER_BOT_AVATAR_CENTER;
  const cy = MATTER_BOT_AVATAR_EYES.cy;
  entry.eyes.setAttribute(
    "transform",
    `translate(${cx + value.eyeX} ${cy + value.eyeY}) scale(${value.eyeScaleX} ${value.eyeScaleY}) translate(${-cx} ${-cy})`,
  );
}

/** Draws the face without motion, once per change. */
function drawStill(entry: AvatarEntry) {
  entry.drawn = "still";
  apply(
    entry,
    matterBotAvatarFrame({ state: entry.state, traits: entry.traits, timeMs: 0, still: true }),
  );
}

function lookAt(entry: AvatarEntry, now: number) {
  if (!pointer || (entry.state !== "idle" && entry.state !== "waiting")) {
    entry.look = undefined;
    return;
  }
  const rect = entry.svg.getBoundingClientRect();
  const dx = pointer.x - (rect.left + rect.width / 2);
  const dy = pointer.y - (rect.top + rect.height / 2);
  if (Math.hypot(dx, dy) > MATTER_BOT_AVATAR_LOOK_RADIUS) {
    entry.look = undefined;
    return;
  }
  entry.wokeAtMs = now;
  const reach = Math.max(rect.width * 2.5, 80);
  entry.look = { x: dx / reach, y: dy / reach };
}

function step(time: number) {
  frame = null;
  const now = matterBotAvatarSharedTimeMs();
  const due = time - lastStepMs >= MATTER_BOT_AVATAR_STEP_MS - 1;
  const checkPointer = pointerDirty && due;
  if (checkPointer) pointerDirty = false;
  let moving = false;
  for (const entry of entries) {
    if (checkPointer && entry.onScreen && !entry.still) lookAt(entry, now);
    if (!runs(entry, now)) {
      if (entry.drawn !== "still") drawStill(entry);
      continue;
    }
    moving = true;
    if (!due) continue;
    entry.drawn = "moving";
    apply(
      entry,
      matterBotAvatarFrame({
        state: entry.state,
        traits: entry.traits,
        timeMs: now,
        hop: hopProgress(entry, now),
        look: entry.look,
      }),
    );
  }
  if (due) lastStepMs = time;
  if (moving || pointerDirty) frame = requestAnimationFrame(step);
}

function wakeAvatars() {
  if (frame === null && typeof requestAnimationFrame !== "undefined")
    frame = requestAnimationFrame(step);
}

function onPointerMove(event: PointerEvent) {
  if (event.pointerType !== "mouse") return;
  pointer = { x: event.clientX, y: event.clientY };
  pointerDirty = true;
  wakeAvatars();
}

function onPointerLeave() {
  pointer = null;
  pointerDirty = true;
  wakeAvatars();
}

function syncPointerListener() {
  const wanted = [...entries].some(
    (entry) => entry.onScreen && !entry.still && entry.size > MATTER_BOT_AVATAR_STILL_MAX_SIZE,
  );
  if (wanted === pointerListening) return;
  pointerListening = wanted;
  if (wanted) {
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    document.documentElement.addEventListener("pointerleave", onPointerLeave);
  } else {
    window.removeEventListener("pointermove", onPointerMove);
    document.documentElement.removeEventListener("pointerleave", onPointerLeave);
    pointer = null;
  }
}

/**
 * Registers an avatar with the one page-wide loop. `observeVisibleAnimation` marks it running
 * only while it is on screen, the page is visible and motion is allowed.
 */
export function registerAvatar(entry: AvatarEntry): () => void {
  entries.add(entry);
  drawStill(entry);
  const stopObserving = observeVisibleAnimation(entry.svg);
  const sync = () => {
    const onScreen = entry.svg.style.getPropertyValue("--visible-animation-state") === "running";
    if (onScreen === entry.onScreen) return;
    entry.onScreen = onScreen;
    if (onScreen) entry.wokeAtMs = matterBotAvatarSharedTimeMs();
    syncPointerListener();
    wakeAvatars();
  };
  const styleObserver = new MutationObserver(sync);
  styleObserver.observe(entry.svg, { attributes: true, attributeFilter: ["style"] });
  sync();
  return () => {
    styleObserver.disconnect();
    stopObserving?.();
    entries.delete(entry);
    syncPointerListener();
  };
}

/** A new state or look: hop (unless this is the first draw) and wake the loop. */
export function updateAvatar(
  entry: AvatarEntry,
  next: Pick<AvatarEntry, "state" | "traits" | "size" | "still">,
  hop: boolean,
) {
  entry.state = next.state;
  entry.traits = next.traits;
  entry.size = next.size;
  entry.still = next.still;
  const now = matterBotAvatarSharedTimeMs();
  entry.wokeAtMs = now;
  if (hop) entry.hopStartMs = now;
  drawStill(entry);
  syncPointerListener();
  wakeAvatars();
}
