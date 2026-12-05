import { useEffect, useRef, useState } from "react";

import { observeResize } from "../../lib/observeResize";
import type { VoiceOrbState } from "../../../../../matter/voice-assistant/voiceOrbState";
import {
  approach,
  clamp01,
  useDarkScheme,
  useVoiceShaderLoop,
  voiceOrbHoldsStill,
} from "./voiceShaderLoop";

// Edge glow, ported from Chris's Lilt (@lilt/visuals edge-glow): a multicolour glow round the
// inside of a rounded edge, thickening with the voice, its colours deepened on a light page.
// Lilt stacks blurred conic-gradient rings in CSS; repainting those blurs every frame is costly,
// so here one shader draws the same three layers (wide glow, tighter counter-turning glow, rim).

const FRAGMENT = `
uniform vec2 uRes;
uniform vec2 uSize;
uniform float uRadius;
uniform float uBand;
uniform vec2 uBlur;
uniform vec2 uTurn;
uniform float uRim;
uniform float uWide;
uniform float uErr;
uniform float uOpacity;
uniform float uLight;
uniform vec3 uStop0;
uniform vec3 uStop1;
uniform vec3 uStop2;
uniform vec3 uStop3;
uniform vec3 uStop4;

const float TAU = 6.28318530718;

vec3 stops(float u) {
  float x = fract(u) * 5.0;
  vec3 a = uStop0, b = uStop1;
  if (x >= 4.0) { a = uStop4; b = uStop0; }
  else if (x >= 3.0) { a = uStop3; b = uStop4; }
  else if (x >= 2.0) { a = uStop2; b = uStop3; }
  else if (x >= 1.0) { a = uStop1; b = uStop2; }
  return mix(a, b, fract(x));
}

vec3 errorStops(float u) {
  float x = fract(u) * 5.0;
  vec3 red = vec3(1.0, 0.271, 0.227);
  vec3 coral = vec3(1.0, 0.42, 0.369);
  vec3 deep = vec3(0.839, 0.184, 0.184);
  vec3 salmon = vec3(1.0, 0.541, 0.478);
  vec3 a = red, b = coral;
  if (x >= 4.0) { a = red; b = red; }
  else if (x >= 3.0) { a = salmon; b = red; }
  else if (x >= 2.0) { a = deep; b = salmon; }
  else if (x >= 1.0) { a = coral; b = deep; }
  return mix(a, b, fract(x));
}

float roundBox(vec2 p, vec2 halfSize, float radius) {
  vec2 q = abs(p) - (halfSize - radius);
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - radius;
}

// A band from the edge to depth band, blurred: the Gaussian's cumulative across the band's inner
// edge, whose corners are rounded by the blur as a CSS blur rounds them.
float blurredBand(vec2 pos, vec2 halfSize, float radius, float band, float blur) {
  vec2 inner = max(halfSize - band, vec2(0.5));
  float corner = min(max(radius - band, 2.0 * blur), min(inner.x, inner.y));
  return 1.0 / (1.0 + exp(-1.702 * roundBox(pos, inner, corner) / max(blur, 0.01)));
}

// On a light page the pastel stops would fade into it: deeper, more saturated stops keep it.
vec3 ink(vec3 c) {
  return mix(c, pow(c, vec3(1.9)), uLight);
}

vec4 over(vec4 top, vec4 under) {
  return top + (1.0 - top.a) * under;
}

void main() {
  vec2 pos = vec2(vUv.x, 1.0 - vUv.y) * uSize - uSize * 0.5;
  vec2 halfSize = uSize * 0.5;
  float radius = min(uRadius, min(halfSize.x, halfSize.y));
  float depth = -roundBox(pos, halfSize, radius);
  if (depth > uBand * 1.3 + uBlur.x * 4.0) {
    gl_FragColor = vec4(0.0);
    return;
  }
  float angle = atan(pos.x, -pos.y) / TAU;
  float a = uTurn.x / TAU;
  float b = uTurn.y / TAU;
  vec3 wide = ink(mix(stops(angle - a), errorStops(angle - a), uErr));
  vec3 tight = ink(mix(stops(-(angle - b)), errorStops(angle - a), uErr));
  vec3 rim = mix(mix(stops(angle - a), vec3(1.0), 0.45 * (1.0 - uLight)), errorStops(angle - a), uErr);
  rim = ink(rim);
  float wideCover = blurredBand(pos, halfSize, radius, uBand * 1.3, uBlur.x);
  float tightCover = blurredBand(pos, halfSize, radius, uBand * 0.6, uBlur.y);
  float rimCover = blurredBand(pos, halfSize, radius, 1.5, 0.4) * uRim;
  wideCover *= uWide;
  vec4 col = vec4(wide * wideCover, wideCover);
  col = over(vec4(tight * tightCover, tightCover), col);
  col = over(vec4(rim * rimCover, rimCover), col);
  gl_FragColor = col * uOpacity;
}
`;

/** Lilt's default accent, #bc82f3, turned to its five stops: purple, pink, blue, coral, amber. */
const STOPS: ReadonlyArray<readonly [number, number, number]> = [0, 41, -40, 82, 120].map(
  (offset, index) => hsl(271 + offset, 0.82, index % 2 ? 0.72 : 0.66),
);

function hsl(hue: number, saturation: number, lightness: number) {
  const h = (((hue % 360) + 360) % 360) / 60;
  const c = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const x = c * (1 - Math.abs((h % 2) - 1));
  const m = lightness - c / 2;
  const [r, g, b] =
    h < 1
      ? [c, x, 0]
      : h < 2
        ? [x, c, 0]
        : h < 3
          ? [0, c, x]
          : h < 4
            ? [0, x, c]
            : h < 5
              ? [x, 0, c]
              : [c, 0, x];
  return [r + m, g + m, b + m] as const;
}

type GlowState = "listening" | "thinking" | "speaking" | "error";
const GLOW_STATES: ReadonlyArray<GlowState> = ["listening", "thinking", "speaking", "error"];

function glowState(state: VoiceOrbState): GlowState {
  if (state === "thinking" || state === "speaking" || state === "error") return state;
  return "listening";
}

/** Fills its positioned parent and glows along its edge, whose corner radius is `radius`. */
export function EdgeGlow(props: {
  readonly state: VoiceOrbState;
  readonly level: number;
  readonly radius: number;
  readonly still?: boolean | undefined;
  readonly className?: string;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 1, height: 1 });
  const sim = useRef({
    a: 0,
    b: (140 * Math.PI) / 180,
    speed: 0,
    band: 0,
    opacity: 0,
    level: 0,
    age: 0,
    weights: { listening: 0, thinking: 0, speaking: 0, error: 0 } as Record<GlowState, number>,
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the parent's size, which only layout knows
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    return observeResize(host, ([entry]) => {
      const box = entry?.contentRect;
      if (box) setSize({ width: Math.max(1, box.width), height: Math.max(1, box.height) });
    });
  }, []);

  const state = glowState(props.state);
  const { level, radius } = props;
  const muted = props.state === "muted";
  const voiceLevel = muted ? 0 : level;
  const light = !useDarkScheme();

  useVoiceShaderLoop({
    hostRef,
    fragment: FRAGMENT,
    width: size.width,
    height: size.height,
    stillKey: `${props.state}:${light}`,
    still: voiceOrbHoldsStill(props.state, props.still),
    onFrame: ({ quad, dt, still }) => {
      const s = sim.current;
      const motion = still ? 0.2 : 1;
      s.age += dt;
      s.level = still ? clamp01(voiceLevel) : approach(s.level, clamp01(voiceLevel), 12, dt);
      for (const key of GLOW_STATES) {
        s.weights[key] = still
          ? key === state
            ? 1
            : 0
          : approach(s.weights[key], key === state ? 1 : 0, 4, dt);
      }
      const w = s.weights;
      const lv = still ? s.level * 0.5 : s.level;
      const targetSpeed =
        w.listening * (35 + lv * 80) +
        w.thinking * 28 +
        w.speaking * (60 + lv * 130) +
        w.error * 10;
      s.speed = approach(s.speed, targetSpeed, 3, dt);
      const turn = ((s.speed * Math.PI) / 180) * motion * dt;
      s.a = (s.a + turn) % (Math.PI * 2);
      s.b = (s.b - turn * 0.7 + Math.PI * 2) % (Math.PI * 2);
      const speakPulse = still ? 0 : 0.5 + 0.5 * Math.sin(s.age * 9);
      const unit = Math.max(6, Math.min(30, Math.min(size.width, size.height) * 0.055));
      // Speaking keeps a wide band between words, so a quiet reply still reads apart from
      // listening; thinking draws in to a narrow band under a bright rim, its soft glow dimmed.
      const bandFactor =
        w.listening * (0.45 + lv * 1.1) +
        w.thinking * 0.55 +
        w.speaking * (1.25 + lv * (0.6 + 0.5 * speakPulse)) +
        w.error * 0.9;
      // A light page takes a stronger glow, or the quiet states fade into it; a dark one needs
      // a floor, or the quiet states sink into it.
      const opacity = light
        ? Math.min(
            1,
            1.4 *
              (w.listening * (0.6 + lv * 0.4) +
                w.thinking * 0.85 +
                w.speaking * (0.8 + lv * 0.2) +
                w.error * 0.9),
          )
        : w.listening * (0.85 + lv * 0.15) + w.thinking + w.speaking + w.error;
      const rim = muted && !light ? 1 : 0.6 + 0.4 * Math.min(1, lv + w.thinking + w.speaking * 0.5);
      s.band = still ? bandFactor * unit : approach(s.band, bandFactor * unit, 10, dt);
      s.opacity = still ? opacity : approach(s.opacity, opacity, 8, dt);

      quad.set2f("uRes", quad.width, quad.height);
      quad.set2f("uSize", size.width, size.height);
      quad.set1f("uRadius", radius);
      quad.set1f("uBand", s.band);
      quad.set2f("uBlur", unit * 1.6, unit * 0.7);
      quad.set2f("uTurn", s.a, s.b);
      quad.set1f("uRim", rim);
      quad.set1f("uWide", 1 - 0.6 * w.thinking);
      quad.set1f("uErr", w.error);
      quad.set1f("uOpacity", s.opacity);
      quad.set1f("uLight", light ? 1 : 0);
      STOPS.forEach(([r, g, b], index) => quad.set3f(`uStop${index}`, r, g, b));
    },
  });

  return (
    <div
      ref={hostRef}
      aria-hidden
      className={props.className}
      style={{
        position: "absolute",
        inset: 0,
        overflow: "hidden",
        borderRadius: radius,
        pointerEvents: "none",
        // Muted is a plain gray ring at full strength, or it fades into the page.
        filter: !muted ? undefined : light ? "grayscale(0.85)" : "grayscale(1)",
        transition: "filter 250ms ease",
      }}
    />
  );
}
