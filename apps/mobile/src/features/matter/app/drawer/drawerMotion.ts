import {
  defineAnimation,
  Easing,
  ReduceMotion,
  type Animation,
  type AnimationCallback,
  type AnimationObject,
  type WithSpringConfig,
  type WithTimingConfig,
} from "react-native-reanimated";

/** Claude's drawer takes four fifths of the screen, leaving a strip of page that is still easy to hit. */
const OPEN_FRACTION = 0.8;
const MIN_WIDTH = 260;
const MAX_WIDTH = 360;
/** Points per second past which a release follows the flick instead of the halfway mark. */
const FLICK_VELOCITY = 500;

/** At accessibility text sizes the chats need the room; the page keeps a strip with its close disc. */
const ACCESSIBILITY_SCALE = 1.6;
const ACCESSIBILITY_STRIP = 76;
const ACCESSIBILITY_MAX_WIDTH = 360;

export function drawerWidthFor(windowWidth: number, fontScale = 1): number {
  const regular = Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, windowWidth * OPEN_FRACTION)));
  if (fontScale < ACCESSIBILITY_SCALE) return regular;
  const roomy = Math.min(ACCESSIBILITY_MAX_WIDTH, windowWidth - ACCESSIBILITY_STRIP);
  return Math.round(Math.max(regular, roomy));
}

/** Where a released drag settles: a flick wins, otherwise whichever side is nearer. */
export function drawerSettlesOpen(offset: number, velocityX: number, width: number): boolean {
  "worklet";
  if (Math.abs(velocityX) > FLICK_VELOCITY) return velocityX > 0;
  return offset > width / 2;
}

/** Follows the finger 1:1 inside the travel; past full open it gives like a rubber band. */
export function drawerDragOffset(raw: number, width: number): number {
  "worklet";
  if (raw <= 0) return 0;
  if (raw <= width) return raw;
  const over = raw - width;
  return width + (over * 40) / (over + 40);
}

/** A tap: critically damped, 90% there in about 0.19s and settled by about 0.3s, as Sleeve's is. */
export const DRAWER_TAP_SPRING = { duration: 400, dampingRatio: 1 } satisfies WithSpringConfig;

/** The tap spring's rate: critically damped, 90% of the way in 0.19s. */
const TAP_OMEGA = 20.5;

interface TapSpring extends Animation<TapSpring> {
  toValue: number;
  velocity: number;
  lastTimestamp: number;
  from: number;
  speed: number;
  start: number;
}

/**
 * The tap's spring to `toValue`, keeping the speed of the motion it takes over as UIKit's additive
 * animations do: turned back on its way, the drawer eases out of its momentum and returns.
 * Reanimated's springs drop a speed that points away from their target, and stop dead.
 */
export function withTapSpring(toValue: number, callback?: AnimationCallback): number {
  "worklet";
  const spring = defineAnimation<TapSpring, AnimationObject>(toValue, () => {
    "worklet";
    return {
      toValue,
      current: toValue,
      velocity: 0,
      lastTimestamp: 0,
      from: 0,
      speed: 0,
      start: 0,
      callback,
      onStart: (state, value, now, previous) => {
        const prior = previous as
          | { velocity?: unknown; lastTimestamp?: unknown }
          | null
          | undefined;
        const speed = prior?.velocity;
        const last = prior?.lastTimestamp;
        const at = typeof value === "number" ? value : toValue;
        state.current = at;
        state.from = at - toValue;
        state.speed = typeof speed === "number" && Number.isFinite(speed) ? speed : 0;
        state.velocity = state.speed;
        // It goes on from the frame the motion it takes over last drew, as Reanimated's springs do.
        state.start = typeof last === "number" && last > 0 && now - last < 64 ? last : now;
        state.lastTimestamp = state.start;
      },
      onFrame: (state, now) => {
        state.lastTimestamp = now;
        const t = Math.max(0, now - state.start) / 1000;
        const decay = Math.exp(-TAP_OMEGA * t);
        const lead = state.speed + TAP_OMEGA * state.from;
        const away = (state.from + lead * t) * decay;
        state.velocity = (state.speed - TAP_OMEGA * lead * t) * decay;
        if (Math.abs(away) < 0.1 && Math.abs(state.velocity) < 10) {
          state.current = toValue;
          state.velocity = 0;
          return true;
        }
        state.current = toValue + away;
        return false;
      },
    } as TapSpring;
  });
  return spring as unknown as number;
}

/** A release keeps the finger's speed; it may ease past open, never past closed. */
export function drawerReleaseSpring(open: boolean, velocity: number): WithSpringConfig {
  "worklet";
  return open
    ? { duration: 320, dampingRatio: 0.95, velocity }
    : { duration: 320, dampingRatio: 1, velocity, overshootClamping: true };
}

/**
 * Reduce Motion: a short slide with no spring, the drawer's content fading in under it. It plays
 * under Reduce Motion, which Reanimated otherwise answers by skipping to the end.
 */
export const DRAWER_REDUCED_TIMING = {
  duration: 200,
  easing: Easing.out(Easing.cubic),
  reduceMotion: ReduceMotion.Never,
} satisfies WithTimingConfig;

/**
 * The drawer shows from a tap's open, before it moves, until it is shut again: every reader flips
 * in one commit, which mounts before the drawer moves. Mounted mid-slide, it held the slide's
 * first frames.
 */
export function createDrawerReveal() {
  // `opening`: a tap's open, held until the drawer moves; `start` moves it, once shown.
  let opening = false;
  let start: (() => void) | null = null;
  let moved = false;
  let shown = false;
  const listeners = new Set<() => void>();
  const update = () => {
    if ((opening || moved) === shown) return;
    shown = !shown;
    for (const listener of listeners) listener();
  };
  return {
    get: () => shown,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    mounted: () => {
      const next = start;
      start = null;
      next?.();
    },
    open: (then: () => void) => {
      start = then;
      opening = true;
      update();
    },
    /** A tap's open that has yet to move gives way to another tap. */
    cancel: () => {
      start = null;
      opening = false;
      update();
    },
    setMoved: (next: boolean) => {
      moved = next;
      if (next) opening = false;
      update();
    },
  };
}
