/*
 * SiriGlass (https://github.com/haplollc/SiriGlass), Copyright (c) 2026 Haplo LLC, MIT licence.
 * Translated from Drop/DropEngine.swift, Voice/VoiceAnalyzer.swift and Voice/VoiceStream.swift
 * by way of Chris's Lilt (@lilt/visuals siri-glass), keeping only what a drop centred on its own
 * needs: the drop blooms from a point, breathes and swells with the voice, and gathers its light
 * into one swirling lens while thinking. Lilt's additions: `dark` puts the light out (error) and
 * `motion` slows the strands under Reduce Motion. Matter's: `settle` draws the drop already out
 * and every ramp finished (a still frame), and `light.w` carries `dark` for the shader's tint.
 */

export type Vec4 = [number, number, number, number];
export type SiriGlassState = "idle" | "listening" | "thinking";

interface Levels {
  loudness: number;
  low: number;
  mid: number;
  high: number;
}

const silence = (): Levels => ({ loudness: 0, low: 0, mid: 0, high: 0 });
const unit = (x: number) => (Number.isFinite(x) ? Math.min(Math.max(x, 0), 1) : 0);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const easeInOut = (t: number) => t * t * (3 - 2 * t);
const clamp01 = (x: number) => Math.min(Math.max(x, 0), 1);

/** The shader's uniforms for one frame, in design points around the drop's centre. */
export interface DropFrame {
  island: Vec4;
  drop: Vec4;
  form: Vec4;
  amps: Vec4;
  phases: Vec4;
  light: Vec4;
  extra: Vec4;
}

/** Bead size as it hangs under the island in the original (170 x 126 pt). */
export const DROP_HALF_WIDTH = 85;
const DROP_HALF_HEIGHT = 63;

const THINK_TIME = 0.35;

/** A damped spring from 0 to 1, started `delay` seconds in. */
function spring(time: number, delay: number, frequency: number, damping: number) {
  const t = time - delay;
  if (!(t > 0)) return 0;
  const w0 = 2 * Math.PI * frequency;
  const wd = w0 * Math.sqrt(1 - damping * damping);
  const decay = Math.exp(-damping * w0 * t);
  return 1 - decay * (Math.cos(wd * t) + ((damping * w0) / wd) * Math.sin(wd * t));
}

const fill = (t: number) => spring(t, 0.09, 1.7, 0.6);

class Ramp {
  from = 0;
  to = 0;
  at = 0;

  value(t: number) {
    return mix(this.from, this.to, easeInOut(clamp01((t - this.at) / THINK_TIME)));
  }

  finish() {
    this.from = this.to;
  }

  set(target: number, t: number) {
    if (target === this.to) return;
    this.from = this.value(t);
    this.to = target;
    this.at = t;
  }
}

/** Smoothed levels (quick to rise, slower to fall) and strand phases that run faster when loud. */
class VoiceDrive {
  levels = silence();
  phases: Vec4 = [0.6, 2.1, 4.0, 0];
  static readonly restSpeed: Vec4 = [1.6, -2.3, 2.9, 1.0];
  static readonly voiceSpeed: Vec4 = [4.6, -5.6, 6.8, 2.6];

  advance(raw: Levels, dt: number, motion: number) {
    if (!(dt > 0)) return;
    const follow = (value: number, target: number, rise: number, fall: number) =>
      value + (target - value) * (1 - Math.exp(-dt / (target > value ? rise : fall)));
    this.levels = {
      loudness: follow(this.levels.loudness, raw.loudness, 0.035, 0.16),
      low: follow(this.levels.low, raw.low, 0.05, 0.22),
      mid: follow(this.levels.mid, raw.mid, 0.04, 0.18),
      high: follow(this.levels.high, raw.high, 0.03, 0.14),
    };
    for (let i = 0; i < 4; i++) {
      this.phases[i] =
        this.phases[i]! +
        (VoiceDrive.restSpeed[i]! + VoiceDrive.voiceSpeed[i]! * this.levels.loudness) * dt * motion;
    }
  }
}

/**
 * Lilt sends only a loudness; this spreads it the way speech does (low = loudness, mid 0.8,
 * high 0.55) and tilts it toward the high strand on a fast rise (a consonant's attack).
 */
class BandSynth {
  private slow = 0;

  next(level: number, dt: number): Levels {
    if (dt > 0) this.slow += (level - this.slow) * (1 - Math.exp(-dt / 0.25));
    const attack = clamp01((level - this.slow) / Math.max(level, 0.08));
    return {
      loudness: unit(level),
      low: unit(level * (1 - 0.35 * attack)),
      mid: unit(level * 0.8),
      high: unit(level * (0.55 + 0.6 * attack)),
    };
  }
}

export class DropEngine {
  private mode: SiriGlassState = "idle";
  private summonedAt: number | null = null;
  private think = new Ramp();
  private dark = new Ramp();
  private swirl = 0;
  private lastClock: number | null = null;
  private drive = new VoiceDrive();
  private synth = new BandSynth();

  /** One frame at `clock` seconds, the drop centred at `centre` and shown `scale` times its size. */
  frame(
    clock: number,
    requested: SiriGlassState,
    level: number,
    centre: { x: number; y: number },
    scale: number,
    backdrop: number,
    options: { dark: boolean; motion: number; settle?: boolean },
  ): DropFrame {
    const { motion } = options;
    const dt = this.lastClock === null ? 0 : Math.min(Math.max(clock - this.lastClock, 0), 0.1);
    this.lastClock = clock;
    if (requested !== this.mode) {
      if (this.mode === "idle") this.summonedAt = clock;
      this.mode = requested;
      this.think.set(requested === "thinking" ? 1 : 0, clock);
    }
    this.dark.set(options.dark ? 1 : 0, clock);
    if (options.settle) {
      // Out long enough for every spring to rest.
      this.summonedAt = Math.min(this.summonedAt ?? clock, clock - 3);
      this.think.finish();
      this.dark.finish();
    }
    const raw = this.mode === "listening" ? this.synth.next(level, dt) : silence();
    this.drive.advance(raw, dt, motion);
    this.swirl += this.think.value(clock) * dt * motion;
    return this.render(clock, centre, scale, backdrop, motion);
  }

  private render(
    clock: number,
    centre: { x: number; y: number },
    scale: number,
    backdrop: number,
    motion: number,
  ): DropFrame {
    const f: DropFrame = {
      island: [0, 0, 0, 0],
      drop: [0, 0, 1, 1],
      form: [3, 0, 0, (clock * motion) % 1000],
      amps: [0, 0, 0, 0],
      phases: [0, 0, 0, 0],
      light: [0, 0, 0, 0],
      extra: [0, 0, 1, 0],
    };
    const summonedAt = this.summonedAt;
    if (summonedAt === null || clock < summonedAt) return f;
    const since = clock - summonedAt;
    const level = this.drive.levels.loudness;

    const drip = spring(since, 0.0, 2.3, 0.78);
    const lengthen = spring(since, 0.03, 2.0, 0.62);
    const kFill = fill(since);
    const thinking = this.think.value(clock);
    const concentrate = 1 - 0.07 * thinking;
    const breath = 1 + (motion < 1 ? 0 : 0.006 * Math.sin(clock * 2 * Math.PI * 0.38));
    const settledHalfW = DROP_HALF_WIDTH * (1 + 0.034 * level) * breath * concentrate;
    const settledHalfH = DROP_HALF_HEIGHT * (1 + 0.028 * level) * breath * concentrate;
    const halfW = mix(16, settledHalfW, kFill);
    const halfH = mix(13, settledHalfH, lengthen);
    const grown = clamp01(kFill);
    const presence = clamp01((drip + lengthen) * 2.5);

    f.island = [centre.x - 1 / scale, centre.y - 1 / scale, 2 / scale, 2 / scale];
    f.drop = [centre.x, centre.y, Math.max(halfW, 1), Math.max(halfH, 1)];
    f.form = [mix(2.0, 2.4, grown), presence, 1, (clock * motion) % 1000];
    f.extra = [grown, 0, scale, backdrop];

    let ignite = easeInOut(clamp01((since - 0.16) / 0.42));
    ignite *= 1 - this.dark.value(clock);
    const lv = this.drive.levels;
    const a1 = mix(2.8 + 11.0 * lv.low, 7.5, thinking);
    const a2 = mix(1.7 + 7.0 * lv.mid, 3.0, thinking);
    const a3 = mix(1.1 + 5.0 * lv.high, 1.8, thinking);
    f.amps = [a1 * ignite, a2 * ignite, a3 * ignite, level * (1 - thinking)];
    const p = this.drive.phases;
    const wrap = (x: number) => x % (2 * Math.PI);
    f.phases = [0, 1, 2, 3].map((i) =>
      wrap(p[i]! + VoiceDrive.restSpeed[i]! * 1.6 * this.swirl),
    ) as Vec4;
    f.light = [ignite, thinking, 0.07 * halfH, this.dark.value(clock)];
    return f;
  }
}
