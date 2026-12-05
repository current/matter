import { useRef } from "react";

import type { VoiceOrbState } from "../../../../../matter/voice-assistant/voiceOrbState";
import { useVoiceOrbEntrance } from "./useVoiceOrbEntrance";
import { VoiceSpeakingHalo } from "./VoiceSpeakingHalo";
import {
  approach,
  clamp01,
  useVoiceShaderLoop,
  voiceOrbHoldsStill,
  voiceOrbToneFilter,
} from "./voiceShaderLoop";

// Live Orb: a marbled violet, teal and rose sphere with two capsule eyes, the look of the Live
// Orb Chris picked in Lilt. That component has no licence, so this is Matter's own shader. While
// thinking the marble calms toward violet and the eyes, now white, look up; speaking or held
// still, the eyes look ahead.

const FRAGMENT = `
uniform vec2 uRes;
uniform float uTime;
uniform vec2 uLook;
uniform float uOpen;
uniform float uThink;

const vec3 VIOLET = vec3(0.486, 0.416, 0.969);
const vec3 TEAL = vec3(0.490, 0.827, 0.780);
const vec3 ROSE = vec3(0.910, 0.706, 0.831);
const vec3 INK = vec3(0.043, 0.043, 0.063);
const vec3 SNOW = vec3(0.980, 0.980, 0.984);

float h21(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

float smoothNoise(vec2 p) {
  vec2 cell = floor(p);
  vec2 t = fract(p);
  t = t * t * (3.0 - 2.0 * t);
  return mix(
    mix(h21(cell), h21(cell + vec2(1.0, 0.0)), t.x),
    mix(h21(cell + vec2(0.0, 1.0)), h21(cell + vec2(1.0, 1.0)), t.x),
    t.y
  );
}

float layered(vec2 p) {
  float sum = 0.0;
  float weight = 0.55;
  for (int i = 0; i < 5; i++) {
    sum += weight * smoothNoise(p);
    p = mat2(1.7, -1.1, 1.1, 1.7) * p + vec2(3.1, 7.9);
    weight *= 0.48;
  }
  return sum;
}

// Turn a direction by the gaze: yaw about y, then pitch about x.
vec3 gaze(vec3 v, vec2 look) {
  float cy = cos(look.x), sy = sin(look.x);
  float cp = cos(look.y), sp = sin(look.y);
  v = vec3(v.x * cy + v.z * sy, v.y, -v.x * sy + v.z * cy);
  return vec3(v.x, v.y * cp + v.z * sp, -v.y * sp + v.z * cp);
}

// Coverage of one capsule eye sitting on the sphere at direction c.
float eye(vec3 n, vec3 c, vec3 across, vec3 upward, float px) {
  vec2 d = vec2(dot(n - c, across), dot(n - c, upward));
  float halfLength = 0.11 * uOpen;
  d.y -= clamp(d.y, -halfLength, halfLength);
  float dist = length(d) - 0.044;
  return (1.0 - smoothstep(-px, px, dist)) * smoothstep(0.1, 0.3, dot(n, c));
}

void main() {
  vec2 p = (vUv - 0.5) * 2.0;
  float px = 2.0 / uRes.y;
  float r = length(p);
  float cover = 1.0 - smoothstep(1.0 - 1.5 * px, 1.0, r);
  if (cover <= 0.0) {
    gl_FragColor = vec4(0.0);
    return;
  }
  vec3 n = vec3(p, sqrt(max(1.0 - r * r, 0.0)));

  // Marble: the wash wraps the sphere, so its veins crowd toward the rim.
  vec2 s = p * (1.05 / (0.6 + 0.4 * n.z));
  float t = uTime;
  vec2 bend = vec2(
    layered(s * 1.1 + vec2(t * 0.21, -t * 0.13)),
    layered(s * 1.1 + vec2(-t * 0.17, t * 0.19) + 5.3)
  );
  vec2 w = s + (bend - 0.5) * 1.9;
  float body = layered(w * 1.5 + vec2(0.0, t * 0.1));
  float wisp = layered(w * 2.6 + vec2(t * 0.07, 1.9));
  float vein = layered(vec2(w.x * 4.2, w.y * 2.6) - vec2(t * 0.16, 0.0) + 2.7);
  vec3 wash = mix(VIOLET, TEAL, smoothstep(0.46, 0.74, body) * (0.6 + 0.4 * smoothstep(0.35, 0.7, wisp)));
  float fleck = smoothstep(0.6, 0.8, vein) * smoothstep(0.35, 0.55, body);
  wash = mix(wash, ROSE, fleck * 0.7);
  wash = mix(wash, VIOLET * 0.9, smoothstep(0.36, 0.16, body) * 0.3);

  vec3 col = mix(wash, VIOLET, 0.45 * uThink);
  col *= mix(0.84, 1.0, pow(n.z, 0.6));

  vec3 across = gaze(vec3(1.0, 0.0, 0.0), uLook);
  vec3 upward = gaze(vec3(0.0, 1.0, 0.0), uLook);
  vec3 left = gaze(normalize(vec3(-0.25, 0.04, 1.0)), uLook);
  vec3 right = gaze(normalize(vec3(0.25, 0.04, 1.0)), uLook);
  float eyes = max(eye(n, left, across, upward, px), eye(n, right, across, upward, px));
  col = mix(col, mix(INK, SNOW, uThink), eyes);

  gl_FragColor = vec4(col * cover, cover);
}
`;

/** Gaze limits in radians: yaw, pitch. */
const WANDER = { yaw: 0.6, pitch: 0.42 };
const THINKING_LOOK = { yaw: -0.28, pitch: 0.5 };
const AHEAD = { yaw: 0, pitch: 0 };

/** `size` is the sphere's diameter; it swells with the voice past the box. */
export function LiveOrb(props: {
  readonly state: VoiceOrbState;
  readonly level: number;
  readonly size: number;
  readonly still?: boolean;
  readonly className?: string;
}) {
  const boxRef = useRef<HTMLSpanElement>(null);
  const hostRef = useRef<HTMLSpanElement>(null);
  const sim = useRef({
    flow: 0,
    level: 0,
    scale: 1,
    think: props.state === "thinking" ? 1 : 0,
    look: { yaw: 0.25, pitch: -0.2 },
    target: { yaw: 0.25, pitch: -0.2 },
    nextGlance: 1.5,
    nextBlink: 2.5,
    blinkAge: 1,
  });
  useVoiceOrbEntrance(boxRef, 0.7);
  const { state, level } = props;
  // Room for the voice to swell it (up to 1.17x) without clipping.
  const canvasSize = Math.round(props.size * 1.18);

  useVoiceShaderLoop({
    hostRef,
    fragment: FRAGMENT,
    width: canvasSize,
    height: canvasSize,
    stillKey: state,
    still: voiceOrbHoldsStill(state, props.still),
    onFrame: ({ quad, dt, time, still }) => {
      const s = sim.current;
      const thinking = state === "thinking";
      const voiced = state === "listening" || state === "hearing" || state === "speaking";
      s.level = approach(s.level, voiced ? clamp01(level) : 0, 14, dt);
      s.think = still ? (thinking ? 1 : 0) : approach(s.think, thinking ? 1 : 0, 5, dt);
      const speed = state === "speaking" ? 0.75 : voiced ? 0.45 : thinking ? 0.2 : 0.12;
      if (!still) s.flow += dt * (speed + s.level * 1.1);

      if (time > s.nextGlance) {
        // Glances land at seeded points so every orb doesn't look the same way.
        const seed = Math.sin(s.nextGlance * 12.9898) * 43758.5453;
        const a = seed - Math.floor(seed);
        const b = (seed * 7.13) % 1;
        s.target = { yaw: (a * 2 - 1) * WANDER.yaw, pitch: (Math.abs(b) * 2 - 1) * WANDER.pitch };
        s.nextGlance = time + 1.6 + a * 2.6;
      }
      const goal = thinking ? THINKING_LOOK : state === "speaking" || still ? AHEAD : s.target;
      const rate = still ? 1000 : 7;
      s.look.yaw = approach(s.look.yaw, goal.yaw, rate, dt);
      s.look.pitch = approach(s.look.pitch, goal.pitch, rate, dt);

      s.blinkAge += dt;
      if (!still && time > s.nextBlink) {
        s.blinkAge = 0;
        s.nextBlink = time + 2.8 + ((s.nextBlink * 3.7) % 3);
      }
      const open = still ? 1 : Math.min(1, Math.abs(s.blinkAge - 0.08) / 0.08);

      const swell = voiced ? 0.98 + 0.19 * s.level : 1;
      s.scale = still ? swell : approach(s.scale, swell, 16, dt);
      const fit = s.scale / 1.18;

      quad.set2f("uRes", quad.width, quad.height);
      quad.set1f("uTime", s.flow);
      quad.set2f("uLook", s.look.yaw, s.look.pitch);
      quad.set1f("uOpen", Math.max(open, 0.12));
      quad.set1f("uThink", s.think);
      const host = hostRef.current;
      if (host) host.style.transform = `scale(${fit})`;
    },
  });

  const overflow = (canvasSize - props.size) / 2;
  return (
    <span
      ref={boxRef}
      aria-hidden
      className={props.className}
      style={{
        position: "relative",
        display: "block",
        width: props.size,
        height: props.size,
        filter: voiceOrbToneFilter(props.state, 113),
        transition: "filter 250ms ease",
      }}
    >
      <VoiceSpeakingHalo speaking={state === "speaking"} level={level} rgb="146, 132, 255" />
      <span
        ref={hostRef}
        style={{
          position: "absolute",
          inset: -overflow,
          pointerEvents: "none",
          transform: `scale(${1 / 1.18})`,
        }}
      />
    </span>
  );
}
