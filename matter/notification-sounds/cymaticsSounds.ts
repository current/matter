/**
 * Exact verbatim synthesis of the `ding` and `arp` UI sounds from
 * https://ui-sound-cymatics.vercel.app/?v=6 (main.js?v=16).
 *
 * Shared by Web/Desktop (live Web Audio API graph) and Mobile (offline Float32 PCM + WAV)
 * so both surfaces produce the exact same sonic recipe with zero external asset files.
 */
import { encodeMonoPcmWav } from "../voice-assistant/audioCuesSynth";

export type CymaticsRecipeName = "ding" | "arp";

export type MatterCompletionSoundId = CymaticsRecipeName | "classic" | "off";

export type MatterMobileCompletionSoundId = CymaticsRecipeName | "off";

export const MATTER_NOTIFICATION_SOUNDS_STORAGE_KEY = "mattr:notification-sounds:v1";

export interface MatterNotificationSoundsConfig {
  readonly agentComplete: MatterCompletionSoundId;
  readonly subagentComplete: MatterCompletionSoundId;
}

export interface MatterMobileNotificationSoundsConfig {
  readonly agentComplete: MatterMobileCompletionSoundId;
  readonly subagentComplete: MatterMobileCompletionSoundId;
}

export const DEFAULT_MATTER_NOTIFICATION_SOUNDS: MatterNotificationSoundsConfig = {
  agentComplete: "arp",
  subagentComplete: "ding",
};

export const DEFAULT_MATTER_MOBILE_NOTIFICATION_SOUNDS: MatterMobileNotificationSoundsConfig = {
  agentComplete: "arp",
  subagentComplete: "ding",
};

export const MATTER_COMPLETION_SOUND_IDS = ["arp", "ding", "classic", "off"] as const;
export const MATTER_MOBILE_COMPLETION_SOUND_IDS = ["arp", "ding", "off"] as const;

export const CYMATICS_SAMPLE_RATE = 48_000;

/** Pentatonic scale intervals verbatim from ui-sound-cymatics.vercel.app main.js?v=16. */
export const CYMATICS_SCALE = [0, 2, 4, 7, 9] as const;

/** Exact recipe order from ui-sound-cymatics.vercel.app main.js?v=16 so seeds match 1:1. */
export const CYMATICS_RECIPE_NAMES = [
  "blip",
  "chirp",
  "bell",
  "arp",
  "pluck",
  "bubble",
  "tick",
  "tap",
  "toggle",
  "pop",
  "ding",
  "success",
  "error",
  "coin",
  "glass",
  "shimmer",
  "sparkle",
  "swoosh",
  "laser",
] as const;

/**
 * Exact master bus parameters from `initAudio()` in ui-sound-cymatics.vercel.app main.js?v=16
 * at neutral FX position (lowpass 20 kHz, highpass 20 Hz, reverbSend 0).
 */
export const CYMATICS_MASTER_BUS = {
  masterGain: 0.7,
  delayMaxTime: 1,
  delayTime: 0.16,
  feedbackGain: 0.28,
  wetGain: 0.22,
  toneFilterType: "lowpass" as const,
  toneFrequency: 3200,
  toneQ: 1,
  compressorThreshold: -14,
  compressorRatio: 4,
  compressorKnee: 30,
  compressorAttack: 0.003,
  compressorRelease: 0.25,
  envelopeFloor: 0.0001,
  voiceStopPad: 0.05,
  startLeadTime: 0.01,
} as const;

/** Authentic mulberry32 seeds from ui-sound-cymatics.vercel.app/?v=6 (ding: E5->B5; arp: C#5->E5->F#5->A5). */
export const CYMATICS_CANONICAL_SEEDS = {
  ding: 0x000000f9,
  arp: 0x00002feb,
} as const satisfies Record<CymaticsRecipeName, number>;

export interface CymaticsVoiceSpec {
  readonly delaySec: number;
  readonly type: "sine" | "triangle";
  readonly freq: number;
  readonly attack: number;
  readonly decay: number;
  readonly peak: number;
}

export interface CymaticsRecipePlan {
  readonly recipe: CymaticsRecipeName;
  readonly seed: number;
  readonly root: number;
  readonly baseFreq: number;
  readonly durationSec: number;
  readonly voices: ReadonlyArray<CymaticsVoiceSpec>;
}

/** Verbatim Mulberry32 PRNG from ui-sound-cymatics.vercel.app main.js?v=16. */
export function mulberry32(seed: number): () => number {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: () => number, arr: readonly T[]): T {
  return arr[Math.floor(rng() * arr.length)]!;
}

function range(rng: () => number, a: number, b: number): number {
  return a + rng() * (b - a);
}

/** Verbatim `noteFreq(semi)` from ui-sound-cymatics.vercel.app main.js?v=16. */
export function cymaticsNoteFreq(semi: number): number {
  return 220 * Math.pow(2, semi / 12);
}

/** Verbatim `interval(f, semis)` from ui-sound-cymatics.vercel.app main.js?v=16. */
export function cymaticsInterval(freq: number, semis: number): number {
  return freq * Math.pow(2, semis / 12);
}

/**
 * Computes the exact scheduled voices for `ding` or `arp` using the verbatim PRNG stream and
 * recipe math from ui-sound-cymatics.vercel.app main.js?v=16.
 */
export function planCymaticsRecipe(
  recipe: CymaticsRecipeName,
  seed: number = CYMATICS_CANONICAL_SEEDS[recipe],
): CymaticsRecipePlan {
  const rng = mulberry32(seed);
  // Advance the PRNG past recipe selection exactly as `playRandomSound()` does so
  // authentic seeds copied from ui-sound-cymatics.vercel.app match 1:1.
  void pick(rng, CYMATICS_RECIPE_NAMES);
  const root = Math.floor(rng() * 10);
  const semi = CYMATICS_SCALE[root % 5]! + 12 * Math.floor(root / 5) + 12;
  const f = cymaticsNoteFreq(semi);
  const voices: CymaticsVoiceSpec[] = [];

  if (recipe === "ding") {
    const second = cymaticsInterval(f, pick(rng, [4, 5, 7]));
    const gap = range(rng, 0.09, 0.15);
    voices.push(
      { delaySec: 0, type: "sine", freq: f, attack: 0.004, decay: 0.45, peak: 0.35 },
      { delaySec: 0, type: "sine", freq: f * 3, attack: 0.004, decay: 0.15, peak: 0.06 },
      { delaySec: gap, type: "sine", freq: second, attack: 0.004, decay: 0.6, peak: 0.35 },
      { delaySec: gap, type: "sine", freq: second * 3, attack: 0.004, decay: 0.2, peak: 0.06 },
    );
    return { recipe, seed, root, baseFreq: f, durationSec: gap + 0.6, voices };
  }

  const steps = 2 + Math.floor(rng() * 3);
  const gap = range(rng, 0.045, 0.09);
  const type = pick(rng, ["sine", "triangle"] as const);
  const dir = rng() > 0.5 ? 1 : -1;
  for (let i = 0; i < steps; i += 1) {
    const idx = root + i * dir * (1 + Math.floor(rng() * 2));
    const stepSemi = CYMATICS_SCALE[((idx % 5) + 5) % 5]! + 12 * Math.floor(idx / 5);
    voices.push({
      delaySec: i * gap,
      type,
      freq: cymaticsNoteFreq(stepSemi + 12),
      attack: 0.004,
      decay: 0.12,
      peak: 0.35,
    });
  }
  return { recipe, seed, root, baseFreq: f, durationSec: steps * gap + 0.12, voices };
}

export function isMatterCompletionSoundId(value: unknown): value is MatterCompletionSoundId {
  return value === "ding" || value === "arp" || value === "classic" || value === "off";
}

export function isMatterMobileCompletionSoundId(
  value: unknown,
): value is MatterMobileCompletionSoundId {
  return value === "ding" || value === "arp" || value === "off";
}

export function parseMatterNotificationSoundsConfig(raw: unknown): MatterNotificationSoundsConfig {
  if (raw === null || typeof raw !== "object") {
    return DEFAULT_MATTER_NOTIFICATION_SOUNDS;
  }
  const record = raw as Record<string, unknown>;
  return {
    agentComplete: isMatterCompletionSoundId(record.agentComplete)
      ? record.agentComplete
      : DEFAULT_MATTER_NOTIFICATION_SOUNDS.agentComplete,
    subagentComplete: isMatterCompletionSoundId(record.subagentComplete)
      ? record.subagentComplete
      : DEFAULT_MATTER_NOTIFICATION_SOUNDS.subagentComplete,
  };
}

export function parseMatterMobileNotificationSoundsConfig(
  raw: unknown,
): MatterMobileNotificationSoundsConfig {
  if (raw === null || typeof raw !== "object") {
    return DEFAULT_MATTER_MOBILE_NOTIFICATION_SOUNDS;
  }
  const record = raw as Record<string, unknown>;
  return {
    agentComplete: isMatterMobileCompletionSoundId(record.agentComplete)
      ? record.agentComplete
      : DEFAULT_MATTER_MOBILE_NOTIFICATION_SOUNDS.agentComplete,
    subagentComplete: isMatterMobileCompletionSoundId(record.subagentComplete)
      ? record.subagentComplete
      : DEFAULT_MATTER_MOBILE_NOTIFICATION_SOUNDS.subagentComplete,
  };
}

interface CymaticsWebAudioBus {
  readonly master: GainNode;
}

const webAudioBuses = new WeakMap<AudioContext, CymaticsWebAudioBus>();

/** Whether the given AudioContext supports the full Cymatics Web Audio synth graph. */
export function supportsCymaticsWebAudio(context: AudioContext): boolean {
  return (
    typeof context.createOscillator === "function" &&
    typeof context.createGain === "function" &&
    typeof context.createDelay === "function" &&
    typeof context.createBiquadFilter === "function" &&
    typeof context.createDynamicsCompressor === "function"
  );
}

function getOrCreateCymaticsBus(context: AudioContext): CymaticsWebAudioBus {
  const existing = webAudioBuses.get(context);
  if (existing) return existing;

  const master = context.createGain();
  master.gain.value = CYMATICS_MASTER_BUS.masterGain;

  const comp = context.createDynamicsCompressor();
  comp.threshold.value = CYMATICS_MASTER_BUS.compressorThreshold;
  comp.ratio.value = CYMATICS_MASTER_BUS.compressorRatio;

  const delay = context.createDelay(CYMATICS_MASTER_BUS.delayMaxTime);
  delay.delayTime.value = CYMATICS_MASTER_BUS.delayTime;

  const feedback = context.createGain();
  feedback.gain.value = CYMATICS_MASTER_BUS.feedbackGain;

  const wet = context.createGain();
  wet.gain.value = CYMATICS_MASTER_BUS.wetGain;

  const tone = context.createBiquadFilter();
  tone.type = CYMATICS_MASTER_BUS.toneFilterType;
  tone.frequency.value = CYMATICS_MASTER_BUS.toneFrequency;

  master.connect(comp);
  master.connect(delay);
  delay.connect(tone);
  tone.connect(feedback);
  feedback.connect(delay);
  tone.connect(wet);
  wet.connect(comp);
  comp.connect(context.destination);

  const bus: CymaticsWebAudioBus = { master };
  webAudioBuses.set(context, bus);
  return bus;
}

/**
 * Schedules the exact verbatim `ding` or `arp` recipe onto a live Web Audio `AudioContext`
 * through the exact Cymatics delay + low-pass + compressor master bus.
 */
export function playCymaticsWebAudio(
  context: AudioContext,
  recipe: CymaticsRecipeName,
  options?: { readonly seed?: number; readonly startTime?: number },
): CymaticsRecipePlan {
  const plan = planCymaticsRecipe(recipe, options?.seed);
  const { master } = getOrCreateCymaticsBus(context);
  const t0 = options?.startTime ?? context.currentTime + CYMATICS_MASTER_BUS.startLeadTime;
  const floor = CYMATICS_MASTER_BUS.envelopeFloor;

  for (const v of plan.voices) {
    const startAt = t0 + v.delaySec;
    const osc = context.createOscillator();
    const gain = context.createGain();
    osc.type = v.type;
    osc.frequency.setValueAtTime(v.freq, startAt);
    gain.gain.setValueAtTime(floor, startAt);
    gain.gain.exponentialRampToValueAtTime(v.peak, startAt + v.attack);
    gain.gain.exponentialRampToValueAtTime(floor, startAt + v.attack + v.decay);
    osc.connect(gain);
    gain.connect(master);
    osc.start(startAt);
    osc.stop(startAt + v.attack + v.decay + CYMATICS_MASTER_BUS.voiceStopPad);
  }

  return plan;
}

/**
 * Pure TypeScript offline DSP renderer for `ding` and `arp` matching the Web Audio graph:
 * exact planned sine/triangle voices, exponential attack/decay envelopes, `master = 0.7`,
 * 160 ms feedback delay through a 3200 Hz RBJ low-pass filter (`Q = 1`, `feedback = 0.28`,
 * `wet = 0.22`), and a -14 dB 4:1 soft-knee compressor. Used by Mobile WAV playback and tests.
 */
export function renderCymaticsSoundPcm(
  recipe: CymaticsRecipeName,
  sampleRate = CYMATICS_SAMPLE_RATE,
  seed: number = CYMATICS_CANONICAL_SEEDS[recipe],
): Float32Array {
  const plan = planCymaticsRecipe(recipe, seed);
  const floor = CYMATICS_MASTER_BUS.envelopeFloor;
  const tailSec = 0.85;
  const dryEndSec = plan.voices.reduce(
    (max, v) => Math.max(max, v.delaySec + v.attack + v.decay),
    0,
  );
  const totalSamples = Math.max(1, Math.ceil((dryEndSec + tailSec) * sampleRate));
  const dry = new Float32Array(totalSamples);
  const nyquist = sampleRate * 0.5;

  for (const v of plan.voices) {
    if (v.freq >= nyquist) continue;
    const startIdx = Math.max(0, Math.round(v.delaySec * sampleRate));
    const count = Math.max(1, Math.round((v.attack + v.decay) * sampleRate));
    const phaseInc = v.freq / sampleRate;
    let phase = 0;

    for (let i = 0; i < count; i += 1) {
      const idx = startIdx + i;
      if (idx >= totalSamples) break;
      const dt = i / sampleRate;
      let env: number;
      if (dt < v.attack) {
        env = floor * Math.pow(v.peak / floor, dt / v.attack);
      } else {
        const decayDt = dt - v.attack;
        env = v.peak * Math.pow(floor / v.peak, Math.min(1, decayDt / v.decay));
      }
      const wave =
        v.type === "sine"
          ? Math.sin(2 * Math.PI * phase)
          : (2 / Math.PI) * Math.asin(Math.sin(2 * Math.PI * phase));
      dry[idx] = (dry[idx] ?? 0) + wave * env;
      phase = (phase + phaseInc) % 1;
    }
  }

  // Exact Cymatics master bus: master gain -> parallel dry + (delay -> 3200 Hz LPF -> feedback/wet) -> comp
  const delaySamples = Math.max(1, Math.round(CYMATICS_MASTER_BUS.delayTime * sampleRate));
  const delayLine = new Float32Array(delaySamples);

  // RBJ 2nd-order low-pass filter coefficients at 3200 Hz, Q = 1 (matching Web Audio BiquadFilterNode)
  const cutoff = Math.min(sampleRate * 0.49, CYMATICS_MASTER_BUS.toneFrequency);
  const w0 = (2 * Math.PI * cutoff) / sampleRate;
  const sinW0 = Math.sin(w0);
  const cosW0 = Math.cos(w0);
  const alpha = sinW0 / (2 * CYMATICS_MASTER_BUS.toneQ);
  const a0 = 1 + alpha;
  const b0 = (1 - cosW0) / (2 * a0);
  const b1 = (1 - cosW0) / a0;
  const b2 = (1 - cosW0) / (2 * a0);
  const a1 = (-2 * cosW0) / a0;
  const a2 = (1 - alpha) / a0;

  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;

  const out = new Float32Array(totalSamples);
  const attackCoeff = Math.exp(-1 / (CYMATICS_MASTER_BUS.compressorAttack * sampleRate));
  const releaseCoeff = Math.exp(-1 / (CYMATICS_MASTER_BUS.compressorRelease * sampleRate));
  const thresholdDb = CYMATICS_MASTER_BUS.compressorThreshold;
  const ratio = CYMATICS_MASTER_BUS.compressorRatio;
  const halfKnee = CYMATICS_MASTER_BUS.compressorKnee / 2;
  let envLevel = 0;

  for (let i = 0; i < totalSamples; i += 1) {
    const masterSample = (dry[i] ?? 0) * CYMATICS_MASTER_BUS.masterGain;
    const dIdx = i % delaySamples;
    const delayed = delayLine[dIdx] ?? 0;

    // 3200 Hz low-pass on delayed signal
    const filtered = b0 * delayed + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = delayed;
    y2 = y1;
    y1 = filtered;

    delayLine[dIdx] = masterSample + filtered * CYMATICS_MASTER_BUS.feedbackGain;
    const summed = masterSample + filtered * CYMATICS_MASTER_BUS.wetGain;

    // Soft-knee dynamics compressor (-14 dB threshold, 4:1 ratio, 30 dB knee)
    const absIn = Math.abs(summed);
    const coeff = absIn > envLevel ? attackCoeff : releaseCoeff;
    envLevel = absIn + coeff * (envLevel - absIn);
    const levelDb = 20 * Math.log10(Math.max(envLevel, 1e-8));
    let gainReductionDb = 0;
    if (levelDb > thresholdDb + halfKnee) {
      gainReductionDb = (levelDb - thresholdDb) * (1 - 1 / ratio);
    } else if (levelDb > thresholdDb - halfKnee) {
      const over = levelDb - (thresholdDb - halfKnee);
      gainReductionDb = ((1 - 1 / ratio) * over * over) / (2 * CYMATICS_MASTER_BUS.compressorKnee);
    }
    const compGain = Math.pow(10, -gainReductionDb / 20);
    out[i] = Math.max(-0.98, Math.min(0.98, summed * compGain));
  }

  // Trim quiet tail below -72 dB after dry end, keeping a 3 ms de-click fade-out
  const minSamples = Math.min(totalSamples, Math.ceil((dryEndSec + 0.16) * sampleRate));
  let trimmedEnd = totalSamples;
  while (trimmedEnd > minSamples && Math.abs(out[trimmedEnd - 1] ?? 0) < 0.00025) {
    trimmedEnd -= 1;
  }
  const result = out.slice(0, trimmedEnd);
  const fadeSamples = Math.min(result.length, Math.round(sampleRate * 0.003));
  for (let i = 0; i < fadeSamples; i += 1) {
    const idx = result.length - fadeSamples + i;
    result[idx] = (result[idx] ?? 0) * (1 - i / fadeSamples);
  }
  return result;
}

/** Encodes a rendered Cymatics `ding` or `arp` sound as a 16-bit mono PCM WAV buffer. */
export function encodeCymaticsSoundWav(
  recipe: CymaticsRecipeName,
  sampleRate = CYMATICS_SAMPLE_RATE,
  seed: number = CYMATICS_CANONICAL_SEEDS[recipe],
): Uint8Array {
  return encodeMonoPcmWav(renderCymaticsSoundPcm(recipe, sampleRate, seed), sampleRate);
}
