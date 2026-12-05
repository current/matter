import { useRef } from "react";

import type { VoiceOrbState } from "../../../../../matter/voice-assistant/voiceOrbState";
import { GLASS_MARBLE_FRAGMENT } from "./glassMarbleShader";
import { useVoiceOrbEntrance } from "./useVoiceOrbEntrance";
import { VoiceSpeakingHalo } from "./VoiceSpeakingHalo";
import {
  approach,
  clamp01,
  useVoiceShaderLoop,
  voiceOrbHoldsStill,
  voiceOrbToneFilter,
} from "./voiceShaderLoop";

// Glass marble, ported from Chris's Lilt (@lilt/visuals glass-marble) with its accent fixed at
// the reference violet. Still when quiet; it swirls and swells a little with the voice and
// shrinks while thinking; speaking wears a violet halo.

/** The share of the canvas the glass spans at rest (shader: R = 0.5173). */
const GLASS_SHARE = 0.5173;
/** One loop of the interior at speed 1, measured from the reference (3.25 s). */
const TURN = (Math.PI * 2) / 3.25;
const STILL = 0.05;
const VOICE_SPEED = 1.9;
const VOICE_GROW = 0.055;
const VOICE_SPARKLE_SPEED = 4.5;
const GLOW_RGB = [131 / 255, 74 / 255, 237 / 255] as const;
const ERROR_RGB = [0.93, 0.26, 0.36] as const;

interface Params {
  [key: string]: number;
  speed: number;
  milk: number;
  bright: number;
  glow: number;
  magenta: number;
  blue: number;
  spark: number;
  scale: number;
  react: number;
}

type MarbleState = "idle" | "listening" | "thinking" | "speaking";

const TARGETS: Record<MarbleState, Params> = {
  idle: {
    speed: STILL,
    milk: 1,
    bright: 1,
    glow: 1,
    magenta: 1,
    blue: 1,
    spark: 1,
    scale: 1,
    react: 0,
  },
  listening: {
    speed: STILL,
    milk: 1,
    bright: 1,
    glow: 1,
    magenta: 1,
    blue: 1.05,
    spark: 1,
    scale: 1,
    react: 1,
  },
  thinking: {
    speed: 1.9,
    milk: 1.05,
    bright: 1,
    glow: 0.95,
    magenta: 0.85,
    blue: 1.2,
    spark: 0.9,
    scale: 0.6,
    react: 0,
  },
  speaking: {
    speed: STILL,
    milk: 1.03,
    bright: 1.01,
    glow: 1.03,
    magenta: 1.1,
    blue: 0.95,
    spark: 1.05,
    scale: 1,
    react: 1,
  },
};

/** Waiting and hearing are Lilt's listening; muted and error rest as its idle, tinted by filter. */
function marbleState(state: VoiceOrbState): MarbleState {
  if (state === "listening" || state === "hearing") return "listening";
  if (state === "thinking" || state === "speaking") return state;
  return "idle";
}

/** `size` is the glass's diameter; its glow and swell draw past the box. */
export function GlassMarbleOrb(props: {
  readonly state: VoiceOrbState;
  readonly level: number;
  readonly size: number;
  readonly still?: boolean;
  readonly className?: string;
}) {
  const hostRef = useRef<HTMLSpanElement>(null);
  const sim = useRef({
    p: { ...TARGETS[marbleState(props.state)] },
    level: 0,
    slow: 0,
    swell: 0,
    phase: 0,
    drift: 0,
    driftSpeed: STILL,
    twinkle: 0,
  });
  const canvasSize = Math.round(props.size / GLASS_SHARE);
  useVoiceOrbEntrance(hostRef, 0.75);

  const state = marbleState(props.state);
  const level = props.level;
  useVoiceShaderLoop({
    hostRef,
    fragment: GLASS_MARBLE_FRAGMENT,
    width: canvasSize,
    height: canvasSize,
    stillKey: state,
    still: voiceOrbHoldsStill(props.state, props.still),
    onFrame: ({ quad, dt, still }) => {
      const s = sim.current;
      const motion = still ? 0.3 : 1;
      const gain = still ? 0.4 : 1;
      const lv = clamp01(level);
      s.level = approach(s.level, lv, 4, dt);
      s.slow = approach(s.slow, lv, 0.5, dt);
      s.swell = approach(s.swell, lv, lv > s.swell ? 12 : 5, dt);
      const t = TARGETS[state];
      const voice = s.level * t.react * gain;
      const target: Params = {
        ...t,
        speed: t.speed + voice * VOICE_SPEED,
        milk: t.milk + voice * 0.08,
        bright: t.bright + voice * 0.03,
        spark: t.spark + voice * 0.2,
        glow: t.glow + s.slow * t.react * gain * 0.1,
      };
      if (still) {
        Object.assign(s.p, target);
      } else {
        const scaleBefore = s.p.scale;
        for (const key in target) s.p[key] = approach(s.p[key]!, target[key]!, 4, dt);
        s.p.scale = approach(scaleBefore, target.scale, 10, dt);
      }
      s.driftSpeed = approach(s.driftSpeed, t.speed + voice ** 0.65 * VOICE_SPARKLE_SPEED, 5, dt);
      s.phase = (s.phase + TURN * s.p.speed * dt * motion) % (Math.PI * 2);
      s.drift = (s.drift + TURN * s.driftSpeed * dt * motion) % (Math.PI * 80);
      s.twinkle =
        (s.twinkle + 3.1 * Math.min(1, 0.12 + s.driftSpeed) * dt * motion) % (Math.PI * 2);

      quad.set2f("uRes", quad.width, quad.height);
      quad.set2f("uOffset", 0, 0);
      quad.set1f("uScale", s.p.scale + s.swell * t.react * gain * VOICE_GROW);
      quad.set1f("uPhase", s.phase);
      quad.set1f("uHue", 0);
      quad.set1f("uMilk", s.p.milk);
      quad.set1f("uBright", s.p.bright);
      quad.set1f("uGlow", s.p.glow);
      quad.set1f("uMagenta", s.p.magenta);
      quad.set1f("uBlue", s.p.blue);
      quad.set1f("uSpark", s.p.spark);
      quad.set1f("uTwinkle", s.twinkle);
      quad.set1f("uDrift", s.drift);
      quad.set1f("uArc", 0);
      quad.set1f("uArcPhase", 0);
      quad.set1f("uErr", 0);
      quad.set3f("uGlowCol", GLOW_RGB[0], GLOW_RGB[1], GLOW_RGB[2]);
      quad.set3f("uErrCol", ERROR_RGB[0], ERROR_RGB[1], ERROR_RGB[2]);
    },
  });

  const overflow = (canvasSize - props.size) / 2;
  return (
    <span
      aria-hidden
      className={props.className}
      style={{
        position: "relative",
        display: "block",
        width: props.size,
        height: props.size,
        filter: voiceOrbToneFilter(props.state, 85),
        transition: "filter 250ms ease",
      }}
    >
      <VoiceSpeakingHalo speaking={props.state === "speaking"} level={level} rgb="150, 92, 240" />
      <span
        ref={hostRef}
        style={{ position: "absolute", inset: -overflow, pointerEvents: "none" }}
      />
    </span>
  );
}
