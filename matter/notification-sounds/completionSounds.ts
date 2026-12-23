/**
 * Matter's completion sounds, written for Matter: a few struck or plucked notes, each a sum of
 * decaying sine modes, rendered to PCM so web, desktop and mobile play the same samples.
 */

export const MATTER_NOTIFICATION_SOUNDS_STORAGE_KEY = "mattr:notification-sounds:v1";

/**
 * Stored on every device, so these never change: `arp` is the finished sound and `ding` the
 * shorter subagent one, whatever the family sounds like.
 */
export type MatterRenderedSoundId = "arp" | "ding";
export type MatterCompletionSoundId = MatterRenderedSoundId | "classic" | "off";
export type MatterMobileCompletionSoundId = MatterRenderedSoundId | "off";

export const MATTER_COMPLETION_SOUND_IDS = ["arp", "ding", "classic", "off"] as const;

export interface MatterNotificationSoundsConfig {
  readonly agentComplete: MatterCompletionSoundId;
  readonly subagentComplete: MatterCompletionSoundId;
}

export interface MatterMobileNotificationSoundsConfig {
  readonly agentComplete: MatterMobileCompletionSoundId;
  readonly subagentComplete: MatterMobileCompletionSoundId;
}

export const DEFAULT_MATTER_NOTIFICATION_SOUNDS = {
  agentComplete: "arp",
  subagentComplete: "ding",
} as const satisfies MatterMobileNotificationSoundsConfig;

export function isMatterCompletionSoundId(value: unknown): value is MatterCompletionSoundId {
  return value === "classic" || isMatterMobileCompletionSoundId(value);
}

function isMatterMobileCompletionSoundId(value: unknown): value is MatterMobileCompletionSoundId {
  return value === "arp" || value === "ding" || value === "off";
}

function parseSounds<Id extends string>(raw: unknown, isId: (value: unknown) => value is Id) {
  const stored = (raw ?? {}) as Partial<Record<keyof MatterNotificationSoundsConfig, unknown>>;
  const { agentComplete, subagentComplete } = DEFAULT_MATTER_NOTIFICATION_SOUNDS;
  return {
    agentComplete: isId(stored.agentComplete) ? stored.agentComplete : agentComplete,
    subagentComplete: isId(stored.subagentComplete) ? stored.subagentComplete : subagentComplete,
  };
}

export function parseMatterNotificationSoundsConfig(raw: unknown): MatterNotificationSoundsConfig {
  return parseSounds(raw, isMatterCompletionSoundId);
}

export function parseMatterMobileNotificationSoundsConfig(
  raw: unknown,
): MatterMobileNotificationSoundsConfig {
  return parseSounds(raw, isMatterMobileCompletionSoundId);
}

interface Mode {
  /** Frequency as a multiple of the note's pitch. */
  readonly ratio: number;
  readonly level: number;
  /** Seconds until this mode has faded by 60 dB. */
  readonly ring: number;
}

interface Note {
  readonly at: number;
  readonly hz: number;
  readonly level: number;
}

interface Score {
  readonly seconds: number;
  readonly peakDb: number;
  /** Shortens every mode's ring, as a hand resting on the object would. */
  readonly damp?: number;
  readonly notes: ReadonlyArray<Note>;
}

interface Family {
  readonly attack: number;
  /** Each mode is a pair this many Hz apart, which beats slowly the way real objects do. */
  readonly split: number;
  readonly modes: ReadonlyArray<Mode>;
  /** The touch itself: a short band of noise. */
  readonly touch?: { readonly hz: number; readonly level: number; readonly ring: number };
  readonly finished: Score;
  readonly subagent: Score;
}

export const MATTER_COMPLETION_SOUND_FAMILIES = {
  /** A fingertip on a wine glass, then a lighter one a fourth above. */
  glass: {
    attack: 0.005,
    split: 1.6,
    modes: [
      { ratio: 1, level: 1, ring: 1.35 },
      { ratio: 2.32, level: 0.2, ring: 0.75 },
      { ratio: 4.25, level: 0.055, ring: 0.3 },
    ],
    finished: {
      seconds: 0.88,
      peakDb: -9,
      notes: [
        { at: 0, hz: 587.33, level: 0.8 },
        { at: 0.115, hz: 783.99, level: 1 },
      ],
    },
    subagent: {
      seconds: 0.34,
      peakDb: -14,
      damp: 0.45,
      notes: [{ at: 0, hz: 783.99, level: 1 }],
    },
  },
  /** Two soft yarn mallets on a rosewood bar, low then home. */
  mallet: {
    attack: 0.003,
    split: 0,
    modes: [
      { ratio: 1, level: 1, ring: 0.5 },
      { ratio: 3.98, level: 0.16, ring: 0.13 },
      { ratio: 9.6, level: 0.025, ring: 0.05 },
    ],
    touch: { hz: 900, level: 0.25, ring: 0.03 },
    finished: {
      seconds: 0.6,
      peakDb: -9,
      notes: [
        { at: 0, hz: 392, level: 0.75 },
        { at: 0.13, hz: 523.25, level: 1 },
      ],
    },
    subagent: {
      seconds: 0.26,
      peakDb: -14,
      damp: 0.7,
      notes: [{ at: 0, hz: 523.25, level: 1 }],
    },
  },
  /** Three nylon strings brushed by one thumb. */
  string: {
    attack: 0.0025,
    split: 0.7,
    modes: [
      { ratio: 1, level: 1, ring: 1.15 },
      { ratio: 2.001, level: 0.52, ring: 0.75 },
      { ratio: 3.004, level: 0.24, ring: 0.36 },
      { ratio: 4.009, level: 0.06, ring: 0.25 },
      { ratio: 5.018, level: 0.07, ring: 0.17 },
      { ratio: 6.03, level: 0.035, ring: 0.12 },
    ],
    touch: { hz: 1400, level: 0.12, ring: 0.018 },
    finished: {
      seconds: 0.85,
      peakDb: -9,
      notes: [
        { at: 0, hz: 293.66, level: 0.8 },
        { at: 0.032, hz: 440, level: 0.8 },
        { at: 0.07, hz: 739.99, level: 0.7 },
      ],
    },
    subagent: {
      seconds: 0.32,
      peakDb: -14,
      damp: 0.45,
      notes: [{ at: 0, hz: 440, level: 1 }],
    },
  },
  /** An open sixth on a felted upright, both keys together. */
  felt: {
    attack: 0.009,
    split: 0.9,
    modes: [
      { ratio: 1, level: 1, ring: 1.3 },
      { ratio: 2.002, level: 0.34, ring: 0.8 },
      { ratio: 3.006, level: 0.11, ring: 0.4 },
      { ratio: 4.014, level: 0.03, ring: 0.28 },
    ],
    touch: { hz: 260, level: 0.5, ring: 0.05 },
    finished: {
      seconds: 0.88,
      peakDb: -9,
      notes: [
        { at: 0, hz: 392, level: 1 },
        { at: 0.006, hz: 659.26, level: 0.75 },
      ],
    },
    subagent: {
      seconds: 0.34,
      peakDb: -14,
      damp: 0.45,
      notes: [{ at: 0, hz: 659.26, level: 1 }],
    },
  },
  /** A small bell heard across a room: it breathes in, and a fifth opens above it. */
  bell: {
    attack: 0.028,
    split: 2.6,
    modes: [
      { ratio: 0.5, level: 0.3, ring: 1.4 },
      { ratio: 1, level: 1, ring: 1.2 },
      { ratio: 1.5, level: 0.16, ring: 0.9 },
      { ratio: 2, level: 0.28, ring: 0.8 },
      { ratio: 2.76, level: 0.06, ring: 0.3 },
    ],
    touch: { hz: 2600, level: 0.22, ring: 0.16 },
    finished: {
      seconds: 0.88,
      peakDb: -9,
      notes: [
        { at: 0, hz: 880, level: 1 },
        { at: 0.07, hz: 1318.51, level: 0.35 },
      ],
    },
    subagent: {
      seconds: 0.34,
      peakDb: -14,
      damp: 0.45,
      notes: [{ at: 0, hz: 880, level: 1 }],
    },
  },
} satisfies Record<string, Family>;

export type MatterCompletionSoundFamily = keyof typeof MATTER_COMPLETION_SOUND_FAMILIES;

/** The family every client plays. Change this one word to change the sounds everywhere. */
export const MATTER_COMPLETION_SOUND_FAMILY: MatterCompletionSoundFamily = "glass";

const SAMPLE_RATE = 48_000;
/** The share of a sound spent easing to silence, so a long ring never ends on an edge. */
const FADE_OUT_SHARE = 0.35;
const TOUCH_FILTER_WIDTH = 0.8;

function addMode(out: Float32Array, start: number, hz: number, level: number, ring: number) {
  const decay = Math.pow(10, -3 / (ring * SAMPLE_RATE));
  const angle = (2 * Math.PI * hz) / SAMPLE_RATE;
  const turnRe = decay * Math.cos(angle);
  const turnIm = decay * Math.sin(angle);
  let re = level;
  let im = 0;
  for (let index = start; index < out.length; index += 1) {
    out[index] = out[index]! + im;
    const next = re * turnRe - im * turnIm;
    im = re * turnIm + im * turnRe;
    re = next;
  }
}

function addTouch(out: Float32Array, start: number, touch: NonNullable<Family["touch"]>) {
  const angle = (2 * Math.PI * touch.hz) / SAMPLE_RATE;
  const radius = Math.exp((-angle * TOUCH_FILTER_WIDTH) / 2);
  const feedback = 2 * radius * Math.cos(angle);
  const gain = 1 - radius;
  const decay = Math.pow(10, -3 / (touch.ring * SAMPLE_RATE));
  // A fixed seed, so a sound is the same samples every time.
  let seed = 0x6d61;
  let level = touch.level * gain;
  let last = 0;
  let beforeLast = 0;
  for (let index = start; index < out.length; index += 1) {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) | 0;
    const next = (seed / 0x80000000) * level + feedback * last - radius * radius * beforeLast;
    // Subtracting the sample before last keeps rumble and hiss out of the band.
    out[index] = out[index]! + next - beforeLast;
    beforeLast = last;
    last = next;
    level *= decay;
  }
}

export function renderMatterCompletionSound(
  sound: MatterRenderedSoundId,
  familyName: MatterCompletionSoundFamily = MATTER_COMPLETION_SOUND_FAMILY,
): Float32Array {
  const family: Family = MATTER_COMPLETION_SOUND_FAMILIES[familyName];
  const score = sound === "arp" ? family.finished : family.subagent;
  const out = new Float32Array(Math.round(score.seconds * SAMPLE_RATE));
  const attack = Math.round(family.attack * SAMPLE_RATE);

  for (const note of score.notes) {
    const start = Math.round(note.at * SAMPLE_RATE);
    const voice = new Float32Array(out.length - start);
    for (const mode of family.modes) {
      const hz = note.hz * mode.ratio;
      const ring = mode.ring * (score.damp ?? 1);
      if (family.split === 0) {
        addMode(voice, 0, hz, mode.level, ring);
      } else {
        addMode(voice, 0, hz, mode.level * 0.7, ring);
        addMode(voice, 0, hz + family.split, mode.level * 0.3, ring);
      }
    }
    if (family.touch) addTouch(voice, 0, family.touch);
    for (let index = 0; index < voice.length; index += 1) {
      const rise = index < attack ? 0.5 - 0.5 * Math.cos((Math.PI * index) / attack) : 1;
      out[start + index] = out[start + index]! + voice[index]! * rise * note.level;
    }
  }

  let peak = 0;
  const fade = Math.round(out.length * FADE_OUT_SHARE);
  for (let index = 0; index < out.length; index += 1) {
    const left = out.length - 1 - index;
    if (left < fade) out[index] = out[index]! * (0.5 - 0.5 * Math.cos((Math.PI * left) / fade));
    peak = Math.max(peak, Math.abs(out[index]!));
  }
  const gain = Math.pow(10, score.peakDb / 20) / peak;
  for (let index = 0; index < out.length; index += 1) out[index] = out[index]! * gain;
  return out;
}

/** A 48 kHz, 16-bit, mono WAV file: what expo-audio plays from disk and browsers decode. */
export function encodeMatterCompletionSoundWav(
  sound: MatterRenderedSoundId,
  familyName?: MatterCompletionSoundFamily,
): Uint8Array<ArrayBuffer> {
  const samples = renderMatterCompletionSound(sound, familyName);
  const dataBytes = samples.length * 2;
  const bytes = new Uint8Array(44 + dataBytes);
  const view = new DataView(bytes.buffer);
  const tag = (offset: number, text: string) => {
    for (let index = 0; index < 4; index += 1) bytes[offset + index] = text.charCodeAt(index);
  };
  tag(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  tag(8, "WAVE");
  tag(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, "data");
  view.setUint32(40, dataBytes, true);
  for (let index = 0; index < samples.length; index += 1) {
    view.setInt16(44 + index * 2, Math.round(samples[index]! * 0x7fff), true);
  }
  return bytes;
}
