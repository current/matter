import * as Schema from "effect/Schema";
import { msg, type Msg } from "gt-react";

import { useLocalStorage } from "./hooks/useLocalStorage";

/** Matter: per device, how the composer shows your voice while you dictate. */
const MATTER_DICTATION_GLOW_STORAGE_KEY = "mattr:dictation-glow:v1";

export const MatterDictationGlowLook = Schema.Literals(["glow", "dither", "off"]);
export type MatterDictationGlowLook = typeof MatterDictationGlowLook.Type;

/** Off is upstream's floating waveform pill, which tests keep. */
export const DEFAULT_MATTER_DICTATION_GLOW: MatterDictationGlowLook =
  import.meta.env.MODE === "test" ? "off" : "glow";

export const MATTER_DICTATION_GLOW_LOOKS: ReadonlyArray<{
  readonly id: MatterDictationGlowLook;
  readonly name: string | Msg;
}> = [
  { id: "glow", name: msg({ context: "dictation glow look" })`Glow` },
  { id: "dither", name: msg({ context: "dictation glow look" })`Dithered` },
  { id: "off", name: msg({ context: "dictation glow look" })`Off` },
];

export function useMatterDictationGlowSetting() {
  return useLocalStorage(
    MATTER_DICTATION_GLOW_STORAGE_KEY,
    DEFAULT_MATTER_DICTATION_GLOW,
    MatterDictationGlowLook,
  );
}

// The capture worklet (speech/pcmWorklet.ts) reports every 50 ms, already eased by these.
const METER_STEP_S = 0.05;
const METER_ATTACK_S = 0.075;
const METER_RELEASE_S = 0.2;

/** Room noise, on the meter's 0–1 scale. */
const QUIET = 0.02;
/** How loud this person usually speaks, learned slowly so a louder word still stands out. */
const PEAK_FLOOR = 0.08;
const PEAK_START = 0.2;
const PEAK_RISE_S = 0.9;
const PEAK_FALL_S = 6;
/** Where their usual voice stands; the rest is headroom for emphasis. */
const USUAL_HEIGHT = 0.74;

/** Spring rates per second, critically damped: a syllable lands in about 90 ms and drops in 200. */
const RISE = 34;
const FALL = 15;
const SETTLE = 5;
/** The ember left while the words are being written. */
const EMBER = 0.26;

/**
 * Turns the microphone's stepped, pre-smoothed meter into one fluid 0–1 motion for the glow. It
 * undoes the meter's easing, scales to how loud this person speaks, then follows on a spring.
 * `sample` is called once per drawn frame; `count` tells a new reading from a repeated one, and
 * is negative once the microphone is off.
 */
export function createDictationGlowFollower() {
  let seen = -1;
  let metered = 0;
  let target = 0;
  let peak = PEAK_START;
  let position = 0;
  let velocity = 0;
  let last = 0;
  return function sample(level: number, count: number, now: number): number {
    if (count !== seen) {
      const constant = level > metered ? METER_ATTACK_S : METER_RELEASE_S;
      const decay = Math.exp((-METER_STEP_S * Math.max(1, count - seen)) / constant);
      const loudness =
        count > seen ? Math.min(1, Math.max(0, (level - metered * decay) / (1 - decay))) : level;
      peak =
        loudness > peak
          ? peak + (loudness - peak) * (1 - Math.exp(-METER_STEP_S / PEAK_RISE_S))
          : Math.max(PEAK_FLOOR, peak * Math.exp(-METER_STEP_S / PEAK_FALL_S));
      const heard = Math.max(0, loudness - QUIET) / (peak - QUIET);
      target = Math.min(1, USUAL_HEIGHT * heard ** 0.85 * (0.85 + 0.15 * Math.min(1, peak / 0.35)));
      seen = count;
      metered = level;
    }
    const dt = last === 0 ? 1 / 60 : Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    const rate = count < 0 ? SETTLE : target > position ? RISE : FALL;
    const goal = count < 0 ? EMBER : target;
    const offset = position - goal;
    const push = velocity + rate * offset;
    const fade = Math.exp(-rate * dt);
    position = goal + (offset + push * dt) * fade;
    velocity = (velocity - rate * push * dt) * fade;
    return Math.min(1, Math.max(0, position));
  };
}

/** voice-glow bends every level through 1 − e^(−3x), which flattens speech; this cancels it. */
export function linearGlowLevel(level: number): number {
  return -Math.log(1 - Math.min(1, Math.max(0, level)) * (1 - Math.exp(-3))) / 3;
}
