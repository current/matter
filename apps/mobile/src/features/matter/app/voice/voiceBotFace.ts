import { SHIPPED_BOT_AVATAR_CENTER, SHIPPED_BOT_AVATAR_EYES } from "../bots/avatar/spec";
import type { VoiceModeSnapshot } from "./voiceModeStore";

export type VoiceBotFaceState =
  | "connecting"
  | "listening"
  | "hearing"
  | "thinking"
  | "speaking"
  | "muted"
  | "error";

export type VoiceBotAccent = "perk" | "tilt" | "lift" | "startle" | "shake";

export const VOICE_BOT_ACCENT_SECONDS: Record<VoiceBotAccent, number> = {
  perk: 0.36,
  tilt: 0.44,
  lift: 0.38,
  startle: 0.32,
  shake: 0.46,
};

export interface VoiceBotRectFrame {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rx: number;
}

export interface VoiceBotMouthFrame extends VoiceBotRectFrame {
  readonly opacity: number;
}

export interface VoiceBotFaceFrame {
  readonly translateX: number;
  readonly translateY: number;
  readonly rotate: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly leftEye: VoiceBotRectFrame;
  readonly rightEye: VoiceBotRectFrame;
  readonly mouth: VoiceBotMouthFrame;
  readonly auraScale: number;
  readonly auraOpacity: number;
}

export interface VoiceBotFaceInput {
  readonly state: VoiceBotFaceState;
  readonly timeSec: number;
  readonly level: number;
  readonly pulse: number;
  readonly seed: number;
  readonly still: boolean;
  readonly accent: VoiceBotAccent | null;
  readonly accentProgress: number;
}

const MOUTH_CY = 154;
const MOUTH_BASE_WIDTH = 22;
const MOUTH_MAX_EXTRA_WIDTH = 16;
const MOUTH_MIN_HEIGHT = 6;
const MOUTH_MAX_EXTRA_HEIGHT = 18;
const BLINK_HALF_SEC = 0.085;

/** Maps the live Voice Mode snapshot to the bot face's expression state. */
export function voiceBotFaceState(snapshot: VoiceModeSnapshot): VoiceBotFaceState {
  const { view, runtime } = snapshot;
  if (view.state === "error" || view.state === "no-permission") return "error";
  if (runtime.status === "connecting") return "connecting";
  if (view.state === "speaking" || (view.state === "tool" && view.speaking)) return "speaking";
  if (view.state === "thinking" || view.state === "tool" || view.state === "approval")
    return "thinking";
  if (view.muted) return "muted";
  if (view.state === "user-speaking") return "hearing";
  return "listening";
}

/** One-shot expressive accent when the bot transitions between voice states. */
export function voiceBotAccentForTransition(
  previous: VoiceBotFaceState,
  next: VoiceBotFaceState,
  interrupted: boolean,
): VoiceBotAccent | null {
  if (interrupted && previous === "speaking" && next !== "speaking") return "startle";
  if (previous === next) return null;
  if (next === "error") return "shake";
  if (next === "hearing" && (previous === "listening" || previous === "connecting")) return "perk";
  if (next === "thinking" && (previous === "hearing" || previous === "listening")) return "tilt";
  if (
    next === "speaking" &&
    (previous === "thinking" || previous === "hearing" || previous === "listening")
  ) {
    return "lift";
  }
  return null;
}

function clamp01(value: number): number {
  "worklet";
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/**
 * Effective 0–1 vocal energy for `speaking` and `hearing`.
 * Uses real `level` whenever the runtime provides it (> 0); otherwise falls back to a smooth
 * harmonic cadence boosted by live transcript/VAD `pulse` so the face stays expressive on iOS
 * where `T3VoiceRuntime` keeps mic/TTS levels on its native `VoiceLevelBus`.
 */
export function voiceBotAudioEnergy(
  state: VoiceBotFaceState,
  level: number,
  timeSec: number,
  pulse: number,
  seed: number,
): number {
  "worklet";
  if (state !== "speaking" && state !== "hearing") return 0;
  const clampedLevel = clamp01(level);
  const clampedPulse = clamp01(pulse);
  if (clampedLevel > 0.01) {
    const perceptual = Math.pow(clampedLevel, 0.72);
    return clamp01(perceptual + clampedPulse * 0.14);
  }
  const phase = (seed % 997) * 0.017;
  if (state === "speaking") {
    const syllable =
      0.5 +
      0.26 * Math.sin(timeSec * 8.4 + phase) +
      0.16 * Math.sin(timeSec * 13.7 + phase * 1.9) +
      0.08 * Math.cos(timeSec * 4.1 + phase * 0.7);
    const phrase = 0.72 + 0.28 * Math.sin(timeSec * 2.1 + phase * 0.5);
    return clamp01(0.18 + syllable * phrase * 0.56 + clampedPulse * 0.28);
  }
  const breath =
    0.5 + 0.3 * Math.sin(timeSec * 5.2 + phase) + 0.2 * Math.sin(timeSec * 9.1 + phase * 1.3);
  return clamp01(0.14 + breath * 0.34 + clampedPulse * 0.32);
}

/** Periodic natural blink (0 = open, 1 = shut), seeded per bot so bots don't blink in unison. */
function blinkAmount(timeSec: number, seed: number): number {
  "worklet";
  const period = 3.6 + (seed % 17) * 0.1;
  const offset = (seed % 31) * 0.11;
  const t = (((timeSec + offset) % period) + period) % period;
  const center = period - 0.35;
  const dist = Math.abs(t - center);
  if (dist >= BLINK_HALF_SEC) return 0;
  const u = 1 - dist / BLINK_HALF_SEC;
  return u * u * (3 - 2 * u);
}

/** Computes a single expressive frame for the bot's face on the UI thread or in tests. */
export function voiceBotFaceFrame(input: VoiceBotFaceInput): VoiceBotFaceFrame {
  "worklet";
  const eyes = SHIPPED_BOT_AVATAR_EYES;
  const { state, still, seed } = input;
  const t = still ? 0 : input.timeSec;
  const phase = (seed % 997) * 0.013;
  const energy = still
    ? state === "speaking"
      ? Math.max(clamp01(input.level), 0.45)
      : state === "hearing"
        ? clamp01(input.level)
        : 0
    : voiceBotAudioEnergy(state, input.level, t, input.pulse, seed);

  let translateX = 0;
  let translateY = 0;
  let rotate = 0;
  let scaleX = 1;
  let scaleY = 1;

  let gazeX = 0;
  let gazeY = 0;
  let leftHeightScale = 1;
  let rightHeightScale = 1;
  let eyeWidthScale = 1;

  let mouthOpen = 0;
  let auraScale = 0.92;
  let auraOpacity = 0;

  switch (state) {
    case "connecting": {
      const breathe = still ? 0 : Math.sin(t * 2.2 + phase);
      translateY = breathe * -0.016;
      scaleX = 1 + breathe * 0.015;
      scaleY = 1 - breathe * 0.012;
      gazeY = -5 + (still ? 0 : Math.sin(t * 1.4 + phase) * 2.5);
      leftHeightScale = 0.94;
      rightHeightScale = 0.94;
      break;
    }
    case "listening": {
      const breathe = still ? 0 : Math.sin(t * 1.75 + phase);
      const sway = still ? 0 : Math.sin(t * 0.85 + phase * 1.7);
      translateY = breathe * -0.014;
      rotate = sway * 1.8;
      scaleX = 1.01 + breathe * 0.012;
      scaleY = 1.01 - breathe * 0.01;
      gazeX = sway * 2.4;
      gazeY = -1.5;
      leftHeightScale = 1.04;
      rightHeightScale = 1.04;
      break;
    }
    case "hearing": {
      const nod = still ? 0 : Math.sin(t * 3.1 + phase);
      translateY = 0.012 + (still ? 0 : nod * 0.012 + energy * 0.01);
      rotate = still ? 1.5 : Math.sin(t * 1.6 + phase) * 2.6;
      scaleX = 1.035 + energy * 0.03;
      scaleY = 1.035 + energy * 0.03;
      gazeY = -2;
      eyeWidthScale = 1.08 + energy * 0.06;
      leftHeightScale = 1.12 + energy * 0.08;
      rightHeightScale = 1.12 + energy * 0.08;
      auraScale = 1.02 + energy * 0.2;
      auraOpacity = energy > 0 ? 0.1 + energy * 0.16 : 0;
      break;
    }
    case "thinking": {
      const sweep = still ? 1 : Math.sin(t * 1.15 + phase);
      const drift = still ? 0 : Math.cos(t * 2.3 + phase);
      translateX = sweep * 0.018;
      translateY = -0.018 + drift * 0.012;
      rotate = -4 * (still ? 1 : 0.65 + 0.35 * sweep);
      scaleX = 0.99;
      scaleY = 1.01;
      gazeX = 10.5 * (still ? 0.85 : sweep);
      gazeY = -10.5 + drift * 2.5;
      leftHeightScale = 0.84;
      rightHeightScale = 0.96;
      eyeWidthScale = 1.02;
      break;
    }
    case "speaking": {
      const bob = still ? 0 : Math.sin(t * 5.8 + phase);
      const groove = still ? 0 : Math.sin(t * 2.4 + phase * 1.4);
      translateY = -0.01 - energy * 0.024 + bob * 0.01;
      rotate = groove * 3.2;
      scaleX = 1.02 + energy * 0.032;
      scaleY = 1.02 + energy * 0.044;
      gazeX = groove * 2.2;
      gazeY = -4.5 - energy * 2.5;
      eyeWidthScale = 1.06 + energy * 0.05;
      // Joyful slight squint on vocal peaks while keeping eyes lively.
      const livelyHeight = 1.08 - energy * 0.16;
      leftHeightScale = livelyHeight;
      rightHeightScale = livelyHeight;
      mouthOpen = energy;
      auraScale = 1.04 + energy * 0.24;
      auraOpacity = 0.12 + energy * 0.18;
      break;
    }
    case "muted": {
      translateY = 0.024;
      scaleX = 0.985;
      scaleY = 0.975;
      gazeY = 6;
      leftHeightScale = 0.32;
      rightHeightScale = 0.32;
      eyeWidthScale = 1.08;
      break;
    }
    case "error": {
      translateY = 0.012;
      rotate = -5;
      scaleX = 0.98;
      scaleY = 0.98;
      gazeY = 3;
      leftHeightScale = 0.62;
      rightHeightScale = 0.84;
      eyeWidthScale = 1.05;
      break;
    }
  }

  // Natural blinks only when alive and eyes are open.
  if (!still && state !== "muted" && state !== "error") {
    const blink = blinkAmount(t, seed);
    if (blink > 0) {
      const lidScale = 1 - 0.88 * blink;
      leftHeightScale *= lidScale;
      rightHeightScale *= lidScale;
    }
  }

  // One-shot transition accents (suppressed when still / reduced motion).
  if (!still && input.accent !== null && input.accentProgress >= 0 && input.accentProgress < 1) {
    const p = input.accentProgress;
    const bell = Math.sin(p * Math.PI);
    switch (input.accent) {
      case "perk":
        translateY -= 0.032 * bell;
        scaleX += 0.03 * bell;
        scaleY += 0.045 * bell;
        leftHeightScale *= 1 + 0.1 * bell;
        rightHeightScale *= 1 + 0.1 * bell;
        break;
      case "tilt":
        rotate -= 5.5 * bell;
        translateY -= 0.015 * bell;
        break;
      case "lift":
        translateY -= 0.038 * bell;
        scaleY += 0.05 * bell;
        scaleX -= 0.02 * bell;
        break;
      case "startle":
        translateY -= 0.045 * bell;
        scaleX += 0.05 * bell;
        scaleY += 0.06 * bell;
        leftHeightScale *= 1 + 0.14 * bell;
        rightHeightScale *= 1 + 0.14 * bell;
        break;
      case "shake": {
        const decay = 1 - p;
        const osc = Math.sin(p * Math.PI * 4) * decay;
        translateX += 0.042 * osc;
        rotate += 6.5 * osc;
        break;
      }
    }
  }

  const eyeWidth = eyes.width * eyeWidthScale;
  const leftHeight = Math.max(5, eyes.height * leftHeightScale);
  const rightHeight = Math.max(5, eyes.height * rightHeightScale);

  const leftEye: VoiceBotRectFrame = {
    x: eyes.leftCx - eyeWidth / 2 + gazeX,
    y: eyes.cy - leftHeight / 2 + gazeY,
    width: eyeWidth,
    height: leftHeight,
    rx: Math.min(eyeWidth, leftHeight) / 2,
  };
  const rightEye: VoiceBotRectFrame = {
    x: eyes.rightCx - eyeWidth / 2 + gazeX,
    y: eyes.cy - rightHeight / 2 + gazeY,
    width: eyeWidth,
    height: rightHeight,
    rx: Math.min(eyeWidth, rightHeight) / 2,
  };

  const mouthWidth = mouthOpen > 0.02 ? MOUTH_BASE_WIDTH + mouthOpen * MOUTH_MAX_EXTRA_WIDTH : 0;
  const mouthHeight = mouthOpen > 0.02 ? MOUTH_MIN_HEIGHT + mouthOpen * MOUTH_MAX_EXTRA_HEIGHT : 0;
  const mouth: VoiceBotMouthFrame = {
    x: SHIPPED_BOT_AVATAR_CENTER - mouthWidth / 2 + gazeX * 0.45,
    y: MOUTH_CY - mouthHeight / 2 + gazeY * 0.25,
    width: mouthWidth,
    height: mouthHeight,
    rx: Math.min(mouthWidth, mouthHeight) / 2,
    opacity: mouthOpen > 0.02 ? clamp01(mouthOpen * 2.4) : 0,
  };

  return {
    translateX,
    translateY,
    rotate,
    scaleX,
    scaleY,
    leftEye,
    rightEye,
    mouth,
    auraScale,
    auraOpacity,
  };
}
