import { Easing, type WithSpringConfig, type WithTimingConfig } from "react-native-reanimated";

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

/** A release keeps the finger's speed; it may ease past open, never past closed. */
export function drawerReleaseSpring(open: boolean, velocity: number): WithSpringConfig {
  "worklet";
  return open
    ? { duration: 320, dampingRatio: 0.95, velocity }
    : { duration: 320, dampingRatio: 1, velocity, overshootClamping: true };
}

/** Reduce Motion: a short slide with no spring, the drawer's content fading in under it. */
export const DRAWER_REDUCED_TIMING = {
  duration: 200,
  easing: Easing.out(Easing.cubic),
} satisfies WithTimingConfig;
