// Ported from Rakazo (github.com/elie222/rakazo, Apache-2.0): ui-web/src/styles.css working
// loops, core/src/avatars/logo-avatar-motion.ts blink/idle/thinking, avatar-life.ts hop and
// clock. Rakazo plays these as CSS; one pure sampler here lets web and native draw one frame.
import type { MatterBotActivity } from "@t3tools/contracts";

import { MATTER_BOT_AVATAR_CENTER, MATTER_BOT_AVATAR_VIEWBOX_SIZE } from "./shapes.ts";

/** What the face shows. */
export type MatterBotAvatarState =
  | "idle"
  | "thinking"
  | "working"
  | "waiting"
  | "error"
  | "offline";

/**
 * A bot's activity as a face: background work reads as thinking, a question or approval as
 * Rakazo's waiting face (heavy lids, no blink), a failed run as its error face.
 */
export function matterBotAvatarState(activity: MatterBotActivity): MatterBotAvatarState {
  switch (activity) {
    case "working":
      return "working";
    case "waiting":
      return "thinking";
    case "needs-you":
      return "waiting";
    case "failed":
      return "error";
    case "offline":
      return "offline";
    default:
      return "idle";
  }
}

/** SVG internals repaint on the main thread, so loops step at about 30 fps. */
export const MATTER_BOT_AVATAR_STEP_MS = 1000 / 30;
/** Avatars this small (px or pt) stay still: their motion would only read as jitter. */
export const MATTER_BOT_AVATAR_STILL_MAX_SIZE = 24;
/** An idle face blinks and glances this long after it last woke, then goes still. */
export const MATTER_BOT_AVATAR_REST_MS = 12_000;
/** A pointer this close (px or pt, from the avatar's centre) wakes a resting face and is watched. */
export const MATTER_BOT_AVATAR_LOOK_RADIUS = 360;
/** The hop a face makes when its state changes. */
export const MATTER_BOT_AVATAR_HOP_MS = 700;

/** Rakazo sizes the working loops in units of a 120-unit body; ours is 259 units across. */
const UNIT = MATTER_BOT_AVATAR_VIEWBOX_SIZE / 120;
/** Rakazo's idle and thinking gaze is authored for 19-unit eye spacing; ours is 45. */
const GAZE = 45 / 19;

export interface MatterBotAvatarTraits {
  readonly seed: number;
  /** Which working body loop (0-9), from the bot's id, as Rakazo picks it. */
  readonly family: number;
  /** Which working eye loop (0-3). */
  readonly eyePattern: number;
  /** Shifts this bot on the shared clock so two bots don't move in unison; copies of one match. */
  readonly phaseMs: number;
  readonly blinkVariant: "three" | "four";
  readonly blinkDelayMs: number;
  readonly phase: number;
  readonly side: 1 | -1;
}

function identitySeed(identity: string): number {
  let hash = 0;
  for (let index = 0; index < identity.length; index++) {
    hash = (hash << 5) - hash + identity.charCodeAt(index);
    hash |= 0;
  }
  return Math.abs(hash);
}

function shippedHash(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash = Math.imul(hash ^ value.charCodeAt(index), 16777619);
  }
  return hash >>> 0;
}

function shippedRandom(seed: number): () => number {
  let value = seed >>> 0;
  return () => {
    value = (value + 1831565813) | 0;
    let next = Math.imul(value ^ (value >>> 15), 1 | value);
    next = (next + Math.imul(next ^ (next >>> 7), 61 | next)) ^ next;
    return ((next ^ (next >>> 14)) >>> 0) / 4294967296;
  };
}

const LOOP_MS = 24_000;

/** Evaluate once per bot (its id), never per frame. */
export function matterBotAvatarTraits(identity: string): MatterBotAvatarTraits {
  const seed = identitySeed(identity);
  const random = shippedRandom(shippedHash(`logo-avatar/v2/${identity}`));
  const blinkVariant = random() < 0.5 ? "three" : "four";
  const blinkDelayMs = -Math.round(random() * LOOP_MS * 1000) / 1000;
  random();
  const phase = random();
  const side = random() > 0.5 ? 1 : -1;
  return {
    seed,
    family: seed % 10,
    eyePattern: seed % 4,
    phaseMs: seed % 10_000,
    blinkVariant,
    blinkDelayMs,
    phase,
    side,
  };
}

/** The shared clock every copy of every avatar reads, on every device. */
export function matterBotAvatarSharedTimeMs(): number {
  // Wall-clock time is the point: copies on different devices must agree.
  // oxlint-disable-next-line effecttsgo/global-date
  return Date.now();
}

type Bezier = readonly [number, number, number, number];
const EASE_IN_OUT: Bezier = [0.42, 0, 0.58, 1];
const TRACK_EASE: Bezier = [0.45, 0, 0.25, 1];

function bezier(progress: number, curve: Bezier): number {
  "worklet";
  if (progress <= 0) return 0;
  if (progress >= 1) return 1;
  const [x1, y1, x2, y2] = curve;
  let low = 0;
  let high = 1;
  for (let index = 0; index < 18; index++) {
    const t = (low + high) / 2;
    const x = 3 * (1 - t) ** 2 * t * x1 + 3 * (1 - t) * t ** 2 * x2 + t ** 3;
    if (x < progress) low = t;
    else high = t;
  }
  const t = (low + high) / 2;
  return 3 * (1 - t) ** 2 * t * y1 + 3 * (1 - t) * t ** 2 * y2 + t ** 3;
}

/** A keyframe: its time (0-1), its values, and the ease of the move that leaves it. */
type Key = readonly [number, readonly number[], Bezier?];

function sampleKeys(keys: readonly Key[], progress: number, fallback: Bezier): readonly number[] {
  "worklet";
  for (let index = 1; index < keys.length; index++) {
    const left = keys[index - 1]!;
    const right = keys[index]!;
    if (progress > right[0]) continue;
    const span = right[0] - left[0];
    const amount = span <= 0 ? 1 : bezier((progress - left[0]) / span, left[2] ?? fallback);
    return left[1].map((value, i) => value + ((right[1][i] ?? value) - value) * amount);
  }
  return keys[keys.length - 1]![1];
}

function cycle(timeMs: number, delayMs: number, periodMs: number): number {
  "worklet";
  return ((((timeMs - delayMs) % periodMs) + periodMs) % periodMs) / periodMs;
}

/** [translateX, translateY (units), rotate (deg), scaleX, scaleY] at each key. */
const BODY_LOOPS: readonly { ms: number; originY: number; keys: readonly Key[] }[] = (() => {
  const float: Key[] = [
    [0, [0, 2, 0, 1.02, 1]],
    [0.5, [0, -3, 0, 0.98, 1]],
    [1, [0, 2, 0, 1.02, 1]],
  ];
  const stretch: Key[] = [
    [0, [0, 2, 0, 1.04, 0.96]],
    [0.5, [0, -3, 0, 0.96, 1.05]],
    [1, [0, 2, 0, 1.04, 0.96]],
  ];
  const sway: Key[] = [
    [0, [-1, 0, -3, 1, 1]],
    [0.5, [1, 0, 3, 1, 1]],
    [1, [-1, 0, -3, 1, 1]],
  ];
  const turn: Key[] = [
    [0, [0, 0, -4, 0.98, 0.98]],
    [0.5, [0, 0, 4, 1.04, 1.04]],
    [1, [0, 0, -4, 0.98, 0.98]],
  ];
  const squash: Key[] = [
    [0, [0, 0, 0, 1.04, 0.96]],
    [0.5, [0, 0, 0, 0.96, 1.04]],
    [1, [0, 0, 0, 1.04, 0.96]],
  ];
  const pulse: Key[] = [
    [0, [0, 0, 0, 0.96, 0.96]],
    [0.45, [0, 0, 0, 1.06, 1.06]],
    [1, [0, 0, 0, 0.96, 0.96]],
  ];
  const ring: Key[] = [
    [0, [0, 0, -4, 1, 1]],
    [0.35, [0, 0, 5, 1, 1]],
    [0.65, [0, 0, -3, 1, 1]],
    [1, [0, 0, -4, 1, 1]],
  ];
  const center = 0.5;
  return [
    { ms: 1800, originY: center, keys: float },
    { ms: 1350, originY: center, keys: stretch },
    { ms: 1600, originY: center, keys: sway },
    { ms: 2400, originY: center, keys: turn },
    { ms: 2400, originY: center, keys: turn },
    { ms: 1350, originY: center, keys: squash },
    { ms: 1100, originY: center, keys: pulse },
    { ms: 1350, originY: 0.2, keys: ring },
    { ms: 1600, originY: center, keys: sway },
    { ms: 1350, originY: center, keys: squash },
  ];
})();

/** [translateX, translateY (fractions of the view box), scaleX, scaleY] at each key. */
const EYE_LOOPS: readonly { ms: number; delayMs: number; keys: readonly Key[] }[] = [
  {
    ms: 6600,
    delayMs: 0,
    keys: [
      [0, [-0.09, 0.01, 1, 0.94]],
      [0.18, [0.09, -0.02, 1, 1.04]],
      [0.34, [0, -0.08, 1.08, 1.08]],
      [0.48, [0, 0, 1.12, 0.82]],
      [0.51, [0, 0, 1.05, 0.08]],
      [0.54, [0, 0, 1.12, 0.9]],
      [0.72, [-0.05, 0.07, 1, 0.9]],
      [0.86, [0.07, 0.03, 1, 1]],
      [1, [-0.09, 0.01, 1, 0.94]],
    ],
  },
  {
    ms: 7200,
    delayMs: -1400,
    keys: [
      [0, [0, -0.08, 1.06, 1.06]],
      [0.16, [0.08, 0.02, 1, 1]],
      [0.31, [0, 0.08, 1, 0.9]],
      [0.46, [-0.08, 0.02, 1, 1]],
      [0.61, [0, 0, 0.88, 1.1]],
      [0.76, [0, -0.07, 1, 1.08]],
      [0.88, [0, 0.06, 1.08, 0.86]],
      [1, [0, -0.08, 1.06, 1.06]],
    ],
  },
  {
    ms: 6100,
    delayMs: -3200,
    keys: [
      [0, [0, 0, 0.9, 1.08]],
      [0.2, [0, 0, 1.14, 0.84]],
      [0.24, [0, 0, 1.08, 0.08]],
      [0.28, [0, 0, 1.02, 1.02]],
      [0.45, [-0.09, -0.03, 1, 0.94]],
      [0.62, [0.09, 0.02, 1, 1.05]],
      [0.8, [0, -0.08, 1.06, 1.06]],
      [1, [0, 0, 0.9, 1.08]],
    ],
  },
  {
    ms: 7800,
    delayMs: -2100,
    keys: [
      [0, [0, 0.07, 1, 0.9]],
      [0.14, [0, -0.09, 1, 1.08]],
      [0.3, [0.08, -0.02, 1, 1]],
      [0.47, [-0.08, 0.03, 1, 0.94]],
      [0.63, [0, 0, 1.12, 0.82]],
      [0.78, [0, -0.07, 0.9, 1.08]],
      [0.91, [0, 0.05, 1.06, 0.9]],
      [1, [0, 0.07, 1, 0.9]],
    ],
  },
];

const BLINK: readonly Key[] = [
  [0, [1], EASE_IN_OUT],
  [50 / 160, [0.06], EASE_IN_OUT],
  [70 / 160, [0.06], EASE_IN_OUT],
  [1, [1], EASE_IN_OUT],
];
const BLINK_STARTS_THREE = [4100, 11500, 20000] as const;
const BLINK_STARTS_FOUR = [3200, 8900, 14200, 21100] as const;
/** [eyeX, eyeY] glance, over the 24 s idle loop. */
const IDLE_GLANCE: readonly Key[] = [
  [0, [0, 0]],
  [0.66, [0, 0]],
  [0.7, [4, -2]],
  [0.78, [4, -2]],
  [0.82, [0, 0]],
  [1, [0, 0]],
];
const BREATHE: readonly Key[] = [
  [0, [1]],
  [0.5, [1.005]],
  [1, [1]],
];
/** [eyeX, eyeY, lid] over the 6 s thinking loop. */
const THINKING: readonly Key[] = [
  [0, [0, -2, 1]],
  [0.08, [0, -2, 1]],
  [0.24, [-9, -8, 0.8]],
  [0.4, [-9, -8, 0.8]],
  [0.56, [-5, -11, 0.68]],
  [0.65, [-5, -11, 0.68]],
  [0.82, [0, -3, 0.9]],
  [0.9, [0, -3, 0.9]],
  [1, [0, -2, 1]],
];
const THINKING_MS = 6000;
/** [rotate, translateY (of the view box), scaleY, eyeY (gaze units)]: crouch, hop, land, rebound. */
const HOP: readonly Key[] = [
  [0, [0, 0, 1, 0], [0.45, 0, 0.55, 1]],
  [0.12, [0, 0.02, 0.86, 4], [0.2, 0.6, 0.4, 1]],
  [0.4, [0, -0.15, 1.03, -6], [0.6, 0, 0.8, 0.4]],
  [0.64, [0, 0.02, 0.84, 3], [0.2, 0.6, 0.4, 1]],
  [0.8, [0, -0.04, 1.03, -1], [0.45, 0, 0.55, 1]],
  [1, [0, 0, 1, 0], [0, 0, 1, 1]],
];

export interface MatterBotAvatarFrame {
  /** Body transform about (center, originY of its height), in view-box units and degrees. */
  readonly bodyX: number;
  readonly bodyY: number;
  readonly bodyRotate: number;
  readonly bodyScaleX: number;
  readonly bodyScaleY: number;
  /** Where the body turns and scales, as a fraction of the view box from the top. */
  readonly bodyOriginY: number;
  /** Eye-pair transform about its own centre, in view-box units. */
  readonly eyeX: number;
  readonly eyeY: number;
  readonly eyeScaleX: number;
  /** Lid and blink: 1 open, 0.06 shut. */
  readonly eyeScaleY: number;
  /** The working glow, 0-1. */
  readonly glow: number;
  /** Whole-face opacity (offline faces fade). */
  readonly opacity: number;
}

export interface MatterBotAvatarFrameInput {
  readonly state: MatterBotAvatarState;
  readonly traits: MatterBotAvatarTraits;
  /** Shared clock time ({@link matterBotAvatarSharedTimeMs}), not time on screen. */
  readonly timeMs: number;
  /** A still face: the state's pose with no loop, blink or hop. */
  readonly still?: boolean;
  /** 0-1 through a hop, or undefined. */
  readonly hop?: number | undefined;
  /** Where the pointer is from the avatar's centre, each axis -1..1, or undefined. */
  readonly look?: { readonly x: number; readonly y: number } | undefined;
}

/** The face at one instant. Pure, allocation-light, and callable from a UI-thread worklet. */
export function matterBotAvatarFrame(input: MatterBotAvatarFrameInput): MatterBotAvatarFrame {
  "worklet";
  const { state, traits } = input;
  const time = input.timeMs + traits.phaseMs;
  let bodyX = 0;
  let bodyY = 0;
  let bodyRotate = 0;
  let bodyScaleX = 1;
  let bodyScaleY = 1;
  let bodyOriginY = 0.5;
  let eyeX = 0;
  let eyeY = 0;
  let eyeScaleX = 1;
  let lid = 1;
  let blink = 1;
  const glow = state === "working" ? 1 : 0;
  const opacity = state === "offline" ? 0.5 : 1;

  if (state === "thinking") {
    eyeX = -3 * traits.side * GAZE;
    eyeY = -4 * GAZE;
    lid = 0.8;
  } else if (state === "waiting") lid = 0.9;
  else if (state === "error") lid = 0.68;
  else if (state === "offline") lid = 0.5;

  if (!input.still) {
    if (state === "working") {
      const body = BODY_LOOPS[traits.family] ?? BODY_LOOPS[0]!;
      const b = sampleKeys(body.keys, cycle(time, 0, body.ms), EASE_IN_OUT);
      bodyX = b[0]! * UNIT;
      bodyY = b[1]! * UNIT;
      bodyRotate = b[2]!;
      bodyScaleX = b[3]!;
      bodyScaleY = b[4]!;
      bodyOriginY = body.originY;
      const eyes = EYE_LOOPS[traits.eyePattern] ?? EYE_LOOPS[0]!;
      const e = sampleKeys(eyes.keys, cycle(time, eyes.delayMs, eyes.ms), EASE_IN_OUT);
      eyeX = e[0]! * MATTER_BOT_AVATAR_VIEWBOX_SIZE;
      eyeY = e[1]! * MATTER_BOT_AVATAR_VIEWBOX_SIZE;
      eyeScaleX = e[2]!;
      lid = e[3]!;
    } else if (state === "idle" || state === "thinking") {
      const t = cycle(time, traits.blinkDelayMs, LOOP_MS) * LOOP_MS;
      const starts = traits.blinkVariant === "three" ? BLINK_STARTS_THREE : BLINK_STARTS_FOUR;
      for (const start of starts) {
        if (t >= start && t <= start + 160) {
          blink = sampleKeys(BLINK, (t - start) / 160, EASE_IN_OUT)[0]!;
          break;
        }
      }
      if (state === "idle") {
        const delay = -LOOP_MS * traits.phase;
        bodyScaleX = bodyScaleY = sampleKeys(BREATHE, cycle(time, delay, LOOP_MS), TRACK_EASE)[0]!;
        if (input.look) {
          eyeX = clamp(input.look.x) * 9 * GAZE;
          eyeY = clamp(input.look.y) * 6 * GAZE;
        } else {
          const glance = sampleKeys(IDLE_GLANCE, cycle(time, delay, LOOP_MS), TRACK_EASE);
          eyeX = glance[0]! * traits.side * GAZE;
          eyeY = glance[1]! * GAZE;
        }
      } else {
        const delay = -THINKING_MS * traits.phase;
        const thought = sampleKeys(THINKING, cycle(time, delay, THINKING_MS), TRACK_EASE);
        eyeX += thought[0]! * traits.side * GAZE;
        eyeY += thought[1]! * GAZE;
        lid = thought[2]!;
      }
    } else if (state === "waiting" && input.look) {
      eyeX = clamp(input.look.x) * 9 * GAZE;
      eyeY = clamp(input.look.y) * 6 * GAZE;
    }
    if (input.hop !== undefined && input.hop > 0 && input.hop < 1) {
      const h = sampleKeys(HOP, input.hop, EASE_IN_OUT);
      bodyRotate += h[0]!;
      bodyY += h[1]! * MATTER_BOT_AVATAR_VIEWBOX_SIZE;
      bodyScaleY *= h[2]!;
      eyeY += h[3]! * GAZE;
    }
  }

  return {
    bodyX,
    bodyY,
    bodyRotate,
    bodyScaleX,
    bodyScaleY,
    bodyOriginY,
    eyeX,
    eyeY,
    eyeScaleX,
    eyeScaleY: lid * blink,
    glow,
    opacity,
  };
}

function clamp(value: number): number {
  "worklet";
  return Math.max(-1, Math.min(1, value));
}

/**
 * Whether an avatar's loop runs now. Small, off-screen, hidden and reduced-motion avatars are
 * still faces; working and thinking faces move; any other face moves while it hops, and an
 * idle face keeps blinking and glancing until {@link MATTER_BOT_AVATAR_REST_MS} after it last
 * woke (a state change or a nearby pointer), then goes still until it wakes again.
 */
export function matterBotAvatarRuns(input: {
  readonly state: MatterBotAvatarState;
  readonly size: number;
  readonly onScreen: boolean;
  readonly reducedMotion: boolean;
  readonly nowMs: number;
  readonly wokeAtMs: number;
  readonly hopping: boolean;
}): boolean {
  if (input.size <= MATTER_BOT_AVATAR_STILL_MAX_SIZE) return false;
  if (!input.onScreen || input.reducedMotion) return false;
  if (input.hopping) return true;
  if (input.state === "working" || input.state === "thinking") return true;
  if (input.state === "idle" || input.state === "waiting")
    return input.nowMs - input.wokeAtMs < MATTER_BOT_AVATAR_REST_MS;
  return false;
}

/** Body transform-origin in view-box units. */
export function matterBotAvatarBodyOrigin(frame: MatterBotAvatarFrame): {
  x: number;
  y: number;
} {
  const top = MATTER_BOT_AVATAR_CENTER - MATTER_BOT_AVATAR_VIEWBOX_SIZE / 2;
  return {
    x: MATTER_BOT_AVATAR_CENTER,
    y: top + MATTER_BOT_AVATAR_VIEWBOX_SIZE * frame.bodyOriginY,
  };
}
