/**
 * Matter's completion sounds, written for Matter: one or two taps on a glass, each a sum of
 * decaying sine modes, rendered to PCM so web, desktop and mobile play the same samples.
 */

export const MATTER_NOTIFICATION_SOUNDS_STORAGE_KEY = "mattr:notification-sounds:v1";

/**
 * Stored on every device, so these never change: `arp` is the finished sound and `ding` the
 * shorter subagent one, whatever they sound like.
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

/** `ratio` is a multiple of the note's pitch; `ring` is the seconds it takes to fade 60 dB. */
const GLASS_MODES = [
  { ratio: 1, level: 1, ring: 1.35 },
  { ratio: 2.32, level: 0.2, ring: 0.75 },
  { ratio: 4.25, level: 0.055, ring: 0.3 },
] as const;
const ATTACK_SECONDS = 0.005;
/** Each mode is a pair this many Hz apart, which beats slowly the way a real glass does. */
const SPLIT_HZ = 1.6;

interface Score {
  readonly seconds: number;
  readonly peakDb: number;
  /** Scales every mode's ring; below 1 it is a hand resting on the glass. */
  readonly damp: number;
  readonly notes: ReadonlyArray<{
    readonly at: number;
    readonly hz: number;
    readonly level: number;
  }>;
}

/** A fingertip on a wine glass, then a lighter one a fourth above; a subagent gets one short tap. */
const SCORES: Record<MatterRenderedSoundId, Score> = {
  arp: {
    seconds: 0.88,
    peakDb: -9,
    damp: 1,
    notes: [
      { at: 0, hz: 587.33, level: 0.8 },
      { at: 0.115, hz: 783.99, level: 1 },
    ],
  },
  ding: {
    seconds: 0.34,
    peakDb: -14,
    damp: 0.45,
    notes: [{ at: 0, hz: 783.99, level: 1 }],
  },
};

const SAMPLE_RATE = 48_000;
/** The share of a sound spent easing to silence, so a long ring never ends on an edge. */
const FADE_OUT_SHARE = 0.35;

function addMode(out: Float32Array, hz: number, level: number, ring: number) {
  const decay = Math.pow(10, -3 / (ring * SAMPLE_RATE));
  const angle = (2 * Math.PI * hz) / SAMPLE_RATE;
  const turnRe = decay * Math.cos(angle);
  const turnIm = decay * Math.sin(angle);
  let re = level;
  let im = 0;
  for (let index = 0; index < out.length; index += 1) {
    out[index] = out[index]! + im;
    const next = re * turnRe - im * turnIm;
    im = re * turnIm + im * turnRe;
    re = next;
  }
}

function renderSound(sound: MatterRenderedSoundId): Float32Array {
  const score = SCORES[sound];
  const out = new Float32Array(Math.round(score.seconds * SAMPLE_RATE));
  const attack = Math.round(ATTACK_SECONDS * SAMPLE_RATE);

  for (const note of score.notes) {
    const start = Math.round(note.at * SAMPLE_RATE);
    const voice = new Float32Array(out.length - start);
    for (const mode of GLASS_MODES) {
      const hz = note.hz * mode.ratio;
      const ring = mode.ring * score.damp;
      addMode(voice, hz, mode.level * 0.7, ring);
      addMode(voice, hz + SPLIT_HZ, mode.level * 0.3, ring);
    }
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
): Uint8Array<ArrayBuffer> {
  const samples = renderSound(sound);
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
