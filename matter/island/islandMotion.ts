/**
 * Island motion: the springs of a reference notch app, about a quarter quicker (duration/bounce as
 * in SwiftUI's `Spring(duration:bounce:)`, response/damping as in `.spring(response:dampingFraction:)`),
 * baked into CSS `linear()` easings at build time so a settled island runs no JavaScript.
 */

export interface IslandSpring {
  /** Stiffness with unit mass. */
  readonly stiffness: number;
  readonly damping: number;
}

/** SwiftUI `Spring(duration:bounce:)` → physical spring (WWDC23 conversion, negative bounce overdamps). */
export function springFromDurationBounce(duration: number, bounce: number): IslandSpring {
  const omega = (2 * Math.PI) / duration;
  const zeta = bounce >= 0 ? Math.max(0.05, 1 - bounce) : 1 / Math.max(0.15, 1 + bounce);
  return { stiffness: omega * omega, damping: 2 * zeta * omega };
}

/** SwiftUI `.spring(response:dampingFraction:)` → physical spring. */
export function springFromResponseDamping(response: number, dampingFraction: number): IslandSpring {
  const omega = (2 * Math.PI) / response;
  return { stiffness: omega * omega, damping: 2 * dampingFraction * omega };
}

export const ISLAND_SPRINGS = {
  expand: springFromDurationBounce(0.45, 0.35),
  collapse: springFromDurationBounce(0.28, -0.2),
  hover: springFromDurationBounce(0.24, 0.325),
  pop: springFromDurationBounce(0.27, 0.45),
  morph: springFromDurationBounce(0.38, 0.375),
  notification: springFromDurationBounce(0.27, 0.3),
  settle: springFromResponseDamping(0.37, 1),
  peek: springFromResponseDamping(0.24, 1),
  press: springFromResponseDamping(0.16, 1),
} as const satisfies Record<string, IslandSpring>;

export type IslandSpringName = keyof typeof ISLAND_SPRINGS;

/** Content transitions, in ms / px. */
export const ISLAND_CONTENT_TRANSITIONS = {
  insert: { blur: 8, y: 12, delayMs: 40, durationMs: 220 },
  remove: { blur: 5.6, y: -12, durationMs: 170 },
  swap: { scale: 0.6, blur: 4 },
  hoverBloom: { x: 1.06, y: 1.075 },
  press: 0.96,
} as const;

/** Live-text glint speed and fallback cycle, matching `matter/shimmer.css` and `matterShimmer.ts`. */
export const ISLAND_SHIMMER = {
  speedEmPerSec: 12.8,
  extraTravelEm: 11.8,
  fps: 60,
  defaultTimeSec: 1.48,
  defaultSteps: 89,
  frameMs: 16.667,
  gridOffsetMs: 4.17,
} as const;

/** Live-text swap timings in ms, matching `matter/shimmer.css`. */
export const ISLAND_LIVE_TEXT = {
  outMs: 100,
  inDelayMs: 166.67,
  inMs: 133.33,
  shimmerDelayMs: 329.17,
} as const;

/** Row presence timings in ms, matching `mts-sub-*` in `matter/timeline-sidebar.css`. */
export const ISLAND_ROW_PRESENCE = {
  openMs: 280,
  fadeMs: 160,
  popMs: 380,
  popDelayMs: 40,
  leaveMs: 160,
  closeMs: 240,
  closeDelayMs: 60,
} as const;

export interface SampledSpringEasing {
  /** CSS `linear()` easing; values above 1 carry the overshoot. */
  readonly easing: string;
  readonly durationMs: number;
}

const SETTLE_DISTANCE = 0.001;
const SETTLE_VELOCITY = 0.01;
const STEP_SECONDS = 0.001;
const MAX_SECONDS = 3;
// One point per 120 Hz frame: `linear()` is straight between points, so sparser points turn the
// spring's curve into visible velocity steps on a ProMotion display.
const POINTS_PER_SECOND = 120;

/** Unit step response of the spring, sampled to a `linear()` easing that ends exactly at 1. */
export function sampleSpringEasing(spring: IslandSpring): SampledSpringEasing {
  const positions: number[] = [0];
  let x = 0;
  let v = 0;
  let t = 0;
  while (t < MAX_SECONDS) {
    v += (-spring.stiffness * (x - 1) - spring.damping * v) * STEP_SECONDS;
    x += v * STEP_SECONDS;
    t += STEP_SECONDS;
    positions.push(x);
    if (Math.abs(1 - x) < SETTLE_DISTANCE && Math.abs(v) < SETTLE_VELOCITY) break;
  }
  const last = positions.length - 1;
  const points = Math.min(last, Math.max(2, Math.ceil(t * POINTS_PER_SECOND)));
  const values: string[] = [];
  for (let i = 0; i <= points; i += 1) {
    const value = i === points ? 1 : (positions[Math.round((i / points) * last)] ?? 1);
    values.push(String(Math.round(value * 1000) / 1000));
  }
  return { easing: `linear(${values.join(", ")})`, durationMs: Math.round(t * 1000) };
}

/** `--island-ease-<name>` / `--island-dur-<name>` custom properties for every spring. */
export function islandMotionCssVariables(): string {
  return Object.entries(ISLAND_SPRINGS)
    .map(([name, spring]) => {
      const sampled = sampleSpringEasing(spring);
      return `--island-ease-${name}: ${sampled.easing};\n    --island-dur-${name}: ${sampled.durationMs}ms;`;
    })
    .join("\n    ");
}
