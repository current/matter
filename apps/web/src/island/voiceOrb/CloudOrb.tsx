import { useRef } from "react";

import type { VoiceOrbState } from "../../../../../matter/voice-assistant/voiceOrbState";
import { useVoiceOrbEntrance } from "./useVoiceOrbEntrance";
import {
  approach,
  clamp01,
  useVoiceShaderLoop,
  voiceOrbHoldsStill,
  voiceOrbToneFilter,
} from "./voiceShaderLoop";

// Cloud: "a soft blue cloud of light", the orb of Chris's Lilt app (its @lilt/orb cloud theme),
// adapted from orb-ui (MIT, Alexander Chen). The look is Lilt's; the states are Matter's: waiting
// rests, hearing you swells with your voice, thinking shrinks to a slow, turning breath, and
// speaking wears a halo that stays between words.

const FRAGMENT = `
uniform vec2 u_resolution;
uniform float u_time;
uniform float u_activity;
uniform float u_turn;
uniform float u_twist;
uniform float u_think;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);

  return mix(
    mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float value = 0.0;
  float amplitude = 0.52;
  mat2 rotation = mat2(0.80, 0.60, -0.60, 0.80);

  for (int octave = 0; octave < 5; octave++) {
    value += amplitude * noise(p);
    p = rotation * p * 1.92 + vec2(9.7, 4.3);
    amplitude *= 0.5;
  }

  return value;
}

void main() {
  vec2 uv = gl_FragCoord.xy / u_resolution;
  vec2 centered = uv - 0.5;
  float radius = length(centered);
  float edge = 1.0 - smoothstep(0.488, 0.5, radius);

  if (edge <= 0.0) discard;

  // Matter: thinking turns the cloud about its centre, twisting the middle further.
  float angle = u_turn + u_twist * (1.0 - smoothstep(0.0, 0.5, radius));
  centered = mat2(cos(angle), sin(angle), -sin(angle), cos(angle)) * centered;
  uv = centered + 0.5;
  vec2 p = centered * 2.0;
  float t = u_time;

  vec2 warp = vec2(
    fbm(p * 1.02 + vec2(t * 0.34, -t * 0.24)),
    fbm(p * 1.08 + vec2(-t * 0.27, t * 0.32) + vec2(6.7, 2.9))
  );
  vec2 curl = vec2(
    sin(p.y * 2.4 + t * 0.68 + warp.y * 3.2),
    cos(p.x * 2.1 - t * 0.61 + warp.x * 3.0)
  );
  vec2 warped =
    p +
    (warp - 0.5) * (1.18 + u_activity * 0.38) +
    curl * (0.035 + u_activity * 0.07);
  float broad = fbm(warped * 0.92 + vec2(t * 0.14, -t * 0.18));
  float folded = fbm(warped * 1.66 + vec2(-t * 0.23, t * 0.19) + 5.2);
  float field = mix(broad, folded, 0.3 + u_activity * 0.14);

  float horizon =
    0.46 +
    0.08 * sin((uv.x + warp.x * 0.2) * 5.4 + t * 0.42) +
    0.16 * (broad - 0.5);
  float upper = smoothstep(horizon - 0.12, horizon + 0.08, uv.y);
  float band = exp(-pow((uv.y - horizon) * (5.2 + u_activity * 0.8), 2.0));
  float cloud = smoothstep(0.24, 0.79, field);

  vec3 deepPeriwinkle = vec3(0.36, 0.39, 0.985);
  vec3 upperPeriwinkle = vec3(0.48, 0.56, 0.985);
  vec3 lowerLavender = vec3(0.72, 0.78, 0.975);
  vec3 milk = vec3(0.89, 0.92, 0.995);

  vec3 color = mix(lowerLavender, upperPeriwinkle, upper);
  float upperDepth = upper * (0.14 + smoothstep(0.42, 0.78, folded) * 0.5);
  color = mix(color, deepPeriwinkle, upperDepth);

  float milkAmount = clamp(band * (0.42 + cloud * 0.62), 0.0, 0.88);
  color = mix(color, milk, milkAmount);

  float lowerMist = (1.0 - upper) * smoothstep(0.58, 0.9, broad) * 0.18;
  color = mix(color, milk, lowerMist);

  // Matter: thinking deepens the cloud toward its periwinkle.
  color = mix(color, deepPeriwinkle * 0.92 + color * 0.12, u_think * 0.38);

  float grain = (noise(gl_FragCoord.xy * 0.64) - 0.5) / 255.0;
  color += grain;

  gl_FragColor = vec4(color * edge, edge);
}
`;

interface CloudPose {
  /** Sphere scale at rest, and how much the level adds. */
  readonly scale: number;
  readonly swell: number;
  /** Flow speed at rest, and how much the level adds. */
  readonly speed: number;
  readonly speedRange: number;
  /** Shader activity (milk band, warp) at rest, and how much the level adds. */
  readonly activity: number;
  readonly activityRange: number;
  /** Halo opacity at rest, and how much the level adds. */
  readonly halo: number;
  readonly haloRange: number;
  readonly think: number;
}

const POSES: Record<VoiceOrbState, CloudPose> = {
  listening: pose({ speed: 0.5, activity: 0.22 }),
  hearing: pose({ swell: 0.2, speed: 0.72, speedRange: 0.9, activity: 0.3, activityRange: 0.4 }),
  thinking: pose({ scale: 0.68, speed: 0.28, activity: 0.12, think: 1 }),
  speaking: pose({
    swell: 0.1,
    speed: 1.4,
    speedRange: 1.4,
    activity: 0.66,
    activityRange: 0.34,
    halo: 0.9,
    haloRange: 0.1,
  }),
  muted: pose({ scale: 0.9, speed: 0.2, activity: 0.1 }),
  error: pose({ speed: 0.2, activity: 0.1 }),
};

function pose(values: Partial<CloudPose>): CloudPose {
  return {
    scale: 1,
    swell: 0,
    speed: 0.24,
    speedRange: 0,
    activity: 0.1,
    activityRange: 0,
    halo: 0,
    haloRange: 0,
    think: 0,
    ...values,
  };
}

/** What a still frame (Reduce Motion) shows for a level that would otherwise move it. */
const STILL_LEVEL = 0.45;
/** Thinking: one breath every 2.4 s, a turn every 11 s, and the middle twisted ahead. */
const BREATH = { rate: (Math.PI * 2) / 2.4, depth: 0.045 };
const TURN_RATE = (Math.PI * 2) / 11;
const TWIST = 1.5;
/** The halo's scale between words, and how far the reply's level pushes it out. */
const HALO_REST = 1.3;
const HALO_SWELL = 0.18;
const HALO_GRADIENT =
  "radial-gradient(circle, rgba(140, 156, 255, 0.7) 50%, rgba(140, 156, 255, 0.28) 60%, rgba(140, 156, 255, 0) 71%)";

/**
 * The Cloud orb. `size` is the sphere's diameter; its swell and the speaking halo draw past the
 * box.
 */
export function CloudOrb(props: {
  readonly state: VoiceOrbState;
  readonly level: number;
  readonly size: number;
  readonly still?: boolean;
  readonly className?: string;
}) {
  const boxRef = useRef<HTMLSpanElement>(null);
  const hostRef = useRef<HTMLSpanElement>(null);
  const haloRef = useRef<HTMLSpanElement>(null);
  const start = POSES[props.state];
  const sim = useRef({
    volume: 0,
    scale: start.scale,
    speed: start.speed,
    activity: start.activity,
    halo: 0,
    think: start.think,
    twist: start.think * TWIST,
    turn: 0,
    breath: 0,
    flow: 0,
  });
  useVoiceOrbEntrance(boxRef, 0.75);
  const { state, level } = props;

  useVoiceShaderLoop({
    hostRef,
    fragment: FRAGMENT,
    width: props.size,
    height: props.size,
    stillKey: state,
    still: voiceOrbHoldsStill(state, props.still),
    onFrame: ({ quad, dt, still }) => {
      const s = sim.current;
      const p = POSES[state];
      const heard = state === "hearing" || state === "speaking" ? clamp01(level) : 0;
      s.volume = still
        ? STILL_LEVEL * Math.sign(heard)
        : approach(s.volume, heard, heard > s.volume ? 11 : 6, dt);
      const breathing = p.think * BREATH.depth * Math.sin(s.breath);
      const target = {
        scale: p.scale + p.swell * s.volume + breathing,
        speed: p.speed + p.speedRange * s.volume,
        activity: p.activity + p.activityRange * s.volume,
        halo: p.halo + p.haloRange * s.volume,
      };
      if (still) {
        Object.assign(s, target, { think: p.think, twist: p.think * TWIST });
        s.turn = p.think * 0.6;
      } else {
        // The voice moves the sphere at once; a change of state eases over about 300 ms.
        s.scale = approach(s.scale, target.scale, p.swell > 0 ? 14 : 7, dt);
        s.speed = approach(s.speed, target.speed, 5, dt);
        s.activity = approach(s.activity, target.activity, 6, dt);
        s.halo = approach(s.halo, target.halo, 12, dt);
        s.think = approach(s.think, p.think, 5, dt);
        s.twist = approach(s.twist, p.think * TWIST, 2.5, dt);
        s.breath = (s.breath + BREATH.rate * dt) % (Math.PI * 2);
        s.turn = (s.turn + TURN_RATE * s.think * dt) % (Math.PI * 2);
        s.flow += dt * s.speed;
      }
      quad.set2f("u_resolution", quad.width, quad.height);
      quad.set1f("u_time", s.flow);
      quad.set1f("u_activity", s.activity);
      quad.set1f("u_turn", s.turn);
      quad.set1f("u_twist", s.twist);
      quad.set1f("u_think", s.think);
      const host = hostRef.current;
      if (host) host.style.transform = `scale(${s.scale})`;
      const halo = haloRef.current;
      if (halo) {
        halo.style.opacity = String(s.halo);
        halo.style.transform = `scale(${s.scale * (HALO_REST + HALO_SWELL * s.volume)})`;
      }
    },
  });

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
        filter: voiceOrbToneFilter(props.state),
        transition: "filter 250ms ease",
      }}
    >
      <span
        ref={haloRef}
        style={{
          position: "absolute",
          inset: 0,
          borderRadius: "50%",
          background: HALO_GRADIENT,
          opacity: 0,
          pointerEvents: "none",
        }}
      />
      <span
        ref={hostRef}
        style={{
          position: "absolute",
          inset: 0,
          borderRadius: "50%",
          transform: `scale(${start.scale})`,
          pointerEvents: "none",
        }}
      />
    </span>
  );
}
