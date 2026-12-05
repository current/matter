import { useEffect, useLayoutEffect, useRef } from "react";

import type { VoiceOrbState } from "../../../../../matter/voice-assistant/voiceOrbState";

// Cloud: "a soft blue cloud of light", the orb of Chris's Lilt app (its @lilt/orb cloud theme),
// adapted from orb-ui (MIT, Alexander Chen). The shader is unchanged; the loop around it is
// Matter's, so it draws only while on screen in a visible window and holds still under
// Reduce Motion.

const VERTEX_SHADER = `
attribute vec2 a_position;

void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER = `
precision highp float;

uniform vec2 u_resolution;
uniform float u_time;
uniform float u_activity;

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

  float grain = (noise(gl_FragCoord.xy * 0.64) - 0.5) / 255.0;
  color += grain;

  gl_FragColor = vec4(color, edge);
}
`;

const GEOMETRY = { listeningMinScale: 0.796, speakingMaxScale: 1.2145, idleDotScale: 0.063 };
const MOTION = {
  activityRiseMs: 210,
  activityFallMs: 380,
  stateTransitionMs: 250,
  idleSpeed: 0.24,
  listeningBaseSpeed: 0.72,
  listeningSpeedRange: 0.78,
  speakingBaseSpeed: 1.65,
  speakingSpeedRange: 1.55,
  entranceHoldMs: 180,
  entranceGrowMs: 300,
  entranceSettleMs: 1350,
};
const LAUNCH_COLOR = "#5659dc";
const FALLBACK_GRADIENT =
  "linear-gradient(180deg, #5c63fb 2%, #7a8ffb 32%, #e3eafa 52%, #b8c7f9 84%)";
const ENTRANCE_OVERSHOOT = 1.178;

const clamp = (value: number, min = 0, max = 1) => Math.min(max, Math.max(min, value));
const mix = (from: number, to: number, progress: number) => from + (to - from) * progress;
const easeOutCubic = (value: number) => 1 - (1 - value) ** 3;

function smoothstepRange(value: number, start: number, end: number) {
  const progress = clamp((value - start) / (end - start));
  return progress * progress * (3 - 2 * progress);
}

function follow(current: number, target: number, riseMs: number, fallMs: number, dt: number) {
  const durationMs = target > current ? riseMs : fallMs;
  if (durationMs <= 0) return target;
  return current + (target - current) * (1 - 0.1 ** ((dt * 1000) / durationMs));
}

function entranceScale(elapsed: number) {
  const { entranceHoldMs: hold, entranceGrowMs: grow, entranceSettleMs: settle } = MOTION;
  if (elapsed <= hold) return GEOMETRY.idleDotScale;
  if (elapsed <= hold + grow) {
    return mix(GEOMETRY.idleDotScale, ENTRANCE_OVERSHOOT, easeOutCubic((elapsed - hold) / grow));
  }
  const settled = elapsed - hold - grow;
  if (settled >= settle) return 1;
  return 1 + (ENTRANCE_OVERSHOOT - 1) * (1 - clamp(settled / settle)) ** 2;
}

function compile(gl: WebGLRenderingContext, type: number, source: string) {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
  gl.deleteShader(shader);
  return null;
}

function createRenderer(canvas: HTMLCanvasElement, diameter: number) {
  const gl = canvas.getContext("webgl", { alpha: true, antialias: true, premultipliedAlpha: true });
  if (!gl) return null;
  const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
  const fragment = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
  const program = gl.createProgram();
  const buffer = gl.createBuffer();
  const release = () => {
    if (program) gl.deleteProgram(program);
    if (buffer) gl.deleteBuffer(buffer);
    if (vertex) gl.deleteShader(vertex);
    if (fragment) gl.deleteShader(fragment);
  };
  if (!vertex || !fragment || !program || !buffer) {
    release();
    return null;
  }
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  const position = gl.getAttribLocation(program, "a_position");
  const resolution = gl.getUniformLocation(program, "u_resolution");
  const time = gl.getUniformLocation(program, "u_time");
  const activity = gl.getUniformLocation(program, "u_activity");
  if (
    !gl.getProgramParameter(program, gl.LINK_STATUS) ||
    position < 0 ||
    !resolution ||
    !time ||
    !activity
  ) {
    release();
    return null;
  }
  const pixels = Math.max(1, Math.round(diameter * Math.min(window.devicePixelRatio || 1, 2)));
  canvas.width = pixels;
  canvas.height = pixels;
  gl.viewport(0, 0, pixels, pixels);
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
    gl.STATIC_DRAW,
  );
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
  gl.uniform2f(resolution, pixels, pixels);
  return {
    draw(flowTime: number, level: number) {
      gl.uniform1f(time, flowTime);
      gl.uniform1f(activity, level);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    },
    release,
  };
}

/** Matter's states on Lilt's: waiting and hearing are its listening; muted and error stay calm. */
function liltState(state: VoiceOrbState): "listening" | "thinking" | "speaking" {
  if (state === "speaking") return "speaking";
  if (state === "listening" || state === "hearing") return "listening";
  return "thinking";
}

/**
 * The Cloud orb. `size` is the sphere's diameter; the box is the same size, so the entrance
 * overshoot and the speaking swell (up to 1.21x) draw past it.
 */
export function CloudOrb(props: {
  readonly state: VoiceOrbState;
  readonly level: number;
  readonly size: number;
  readonly className?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dotRef = useRef<HTMLSpanElement>(null);
  const live = useRef({ state: props.state, level: props.level });
  const wakeRef = useRef<() => void>(() => {});

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the draw loop reads the newest state and level between renders
  useLayoutEffect(() => {
    const changed = live.current.state !== props.state;
    live.current = { state: props.state, level: props.level };
    // A still orb (Reduce Motion) draws one frame per state change.
    if (changed && matchMedia("(prefers-reduced-motion: reduce)").matches) wakeRef.current();
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- owns the WebGL surface and its draw loop
  useEffect(() => {
    const canvas = canvasRef.current;
    const dot = dotRef.current;
    if (!canvas || !dot) return;
    const renderer = createRenderer(canvas, props.size);
    if (!renderer) canvas.style.background = FALLBACK_GRADIENT;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    let onScreen = true;
    let frame = 0;
    let previous = 0;
    let entranceStarted: number | undefined = performance.now();
    let volume = 0;
    let audioScale = 1;
    let flowTime = 0;

    const draw = (now: number) => {
      const dt = previous ? Math.min((now - previous) / 1000, 0.05) : 1 / 60;
      previous = now;
      const state = liltState(live.current.state);
      const still = reduced.matches;
      volume = still
        ? 0
        : follow(
            volume,
            clamp(live.current.level),
            MOTION.activityRiseMs,
            MOTION.activityFallMs,
            dt,
          );
      const target =
        state === "listening"
          ? 1 - volume * (1 - GEOMETRY.listeningMinScale)
          : state === "speaking"
            ? 1 + volume * (GEOMETRY.speakingMaxScale - 1)
            : 1;
      audioScale = still
        ? 1
        : follow(audioScale, target, MOTION.stateTransitionMs, MOTION.stateTransitionMs, dt);
      let scale = audioScale;
      let surface = 1;
      let dotOpacity = 0;
      if (entranceStarted !== undefined && !still) {
        const elapsed = now - entranceStarted;
        const { entranceHoldMs: hold, entranceGrowMs: grow, entranceSettleMs: settle } = MOTION;
        scale =
          entranceScale(elapsed) * mix(1, audioScale, clamp((elapsed - hold - grow) / settle));
        surface = smoothstepRange(elapsed, hold + grow * 0.22, hold + grow * 0.8);
        dotOpacity = 1 - smoothstepRange(elapsed, hold + grow * 0.58, hold + grow);
        if (elapsed >= hold + grow + settle) entranceStarted = undefined;
      } else {
        entranceStarted = undefined;
      }
      canvas.style.opacity = String(surface);
      canvas.style.transform = `scale(${scale})`;
      dot.style.opacity = String(dotOpacity);
      dot.style.transform = `scale(${scale})`;
      let speed = MOTION.idleSpeed;
      let activity = 0.1;
      if (state === "listening") {
        speed = MOTION.listeningBaseSpeed + volume * MOTION.listeningSpeedRange;
        activity = 0.28 + volume * 0.32;
      } else if (state === "speaking") {
        speed = MOTION.speakingBaseSpeed + volume * MOTION.speakingSpeedRange;
        activity = 0.66 + volume * 0.34;
      }
      if (!still) flowTime += dt * speed;
      renderer?.draw(flowTime, activity);
      // Reduce Motion draws one frame per change and stops.
      frame = still ? 0 : requestAnimationFrame(draw);
    };

    const wake = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      previous = 0;
      if (!onScreen || document.visibilityState === "hidden") return;
      frame = requestAnimationFrame(draw);
    };
    wakeRef.current = wake;
    const visibility = new IntersectionObserver(([entry]) => {
      onScreen = entry?.isIntersecting ?? true;
      wake();
    });
    visibility.observe(canvas);
    document.addEventListener("visibilitychange", wake);
    reduced.addEventListener("change", wake);
    wake();
    return () => {
      cancelAnimationFrame(frame);
      visibility.disconnect();
      document.removeEventListener("visibilitychange", wake);
      reduced.removeEventListener("change", wake);
      renderer?.release();
    };
  }, [props.size]);

  const tone =
    props.state === "error"
      ? "hue-rotate(128deg) saturate(1.5)"
      : props.state === "muted"
        ? "grayscale(0.85) opacity(0.7)"
        : undefined;
  return (
    <span
      aria-hidden
      className={props.className}
      style={{
        position: "relative",
        display: "block",
        width: props.size,
        height: props.size,
        borderRadius: "50%",
        filter: tone,
        transition: "filter 250ms ease",
      }}
    >
      <span
        ref={dotRef}
        style={{
          position: "absolute",
          inset: 0,
          borderRadius: "50%",
          background: LAUNCH_COLOR,
          opacity: 0,
          transform: `scale(${GEOMETRY.idleDotScale})`,
        }}
      />
      <canvas
        ref={canvasRef}
        style={{
          position: "absolute",
          inset: 0,
          display: "block",
          width: props.size,
          height: props.size,
          borderRadius: "50%",
          opacity: 0,
          transform: `scale(${GEOMETRY.idleDotScale})`,
        }}
      />
    </span>
  );
}
