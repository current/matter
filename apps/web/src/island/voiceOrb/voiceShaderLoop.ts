import { useEffect, useLayoutEffect, useRef, useSyncExternalStore, type RefObject } from "react";

// The loop every Voice Mode visual shares: one WebGL context per mount, drawn only while on screen
// in a visible window, one still frame under Reduce Motion or while the orb is told to hold still.

const VERTEX_SHADER = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const FRAGMENT_HEADER = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 vUv;
`;

export interface ShaderQuad {
  /** Drawing buffer size in device pixels. */
  readonly width: number;
  readonly height: number;
  set1f(name: string, x: number): void;
  set2f(name: string, x: number, y: number): void;
  set3f(name: string, x: number, y: number, z: number): void;
  set4f(name: string, x: number, y: number, z: number, w: number): void;
}

export interface ShaderFrame {
  readonly quad: ShaderQuad;
  /** Seconds since the last frame, at most 50 ms. */
  readonly dt: number;
  /** Seconds the loop has run; it stops while the loop is stopped. */
  readonly time: number;
  /** Reduce Motion, or the orb holds still: this is the one frame drawn. */
  readonly still: boolean;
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

function createQuad(canvas: HTMLCanvasElement, fragment: string) {
  const gl = canvas.getContext("webgl", {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: "low-power",
  });
  if (!gl) return null;
  const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
  const fragmentShader = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT_HEADER + fragment);
  const program = gl.createProgram();
  const buffer = gl.createBuffer();
  const release = () => {
    if (program) gl.deleteProgram(program);
    if (buffer) gl.deleteBuffer(buffer);
    if (vertex) gl.deleteShader(vertex);
    if (fragmentShader) gl.deleteShader(fragmentShader);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  };
  if (!vertex || !fragmentShader || !program || !buffer) {
    release();
    return null;
  }
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragmentShader);
  gl.bindAttribLocation(program, 0, "aPos");
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    release();
    return null;
  }
  // Bound so React's hook-name lint does not read WebGL's useProgram as a hook.
  const activateProgram = gl.useProgram.bind(gl);
  activateProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.disable(gl.BLEND);
  const locations = new Map<string, WebGLUniformLocation | null>();
  const at = (name: string) => {
    let location = locations.get(name);
    if (location === undefined) {
      location = gl.getUniformLocation(program, name);
      locations.set(name, location);
    }
    return location;
  };
  const quad: ShaderQuad = {
    get width() {
      return canvas.width;
    },
    get height() {
      return canvas.height;
    },
    set1f: (name, x) => gl.uniform1f(at(name), x),
    set2f: (name, x, y) => gl.uniform2f(at(name), x, y),
    set3f: (name, x, y, z) => gl.uniform3f(at(name), x, y, z),
    set4f: (name, x, y, z, w) => gl.uniform4f(at(name), x, y, z, w),
  };
  return {
    quad,
    resize(cssWidth: number, cssHeight: number) {
      const dpr = Math.min(Math.max(window.devicePixelRatio || 1, 1), 2);
      const width = Math.max(1, Math.round(cssWidth * dpr));
      const height = Math.max(1, Math.round(cssHeight * dpr));
      if (canvas.width === width && canvas.height === height) return;
      canvas.width = width;
      canvas.height = height;
      gl.viewport(0, 0, width, height);
    },
    draw() {
      if (gl.isContextLost()) return;
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    release,
  };
}

/**
 * Runs `onFrame` and draws `fragment` (which gets `varying vec2 vUv`, y up, and writes
 * premultiplied alpha) on a canvas filling `hostRef`, sized `width` x `height` CSS px (a new
 * size resizes the buffer). Each mount makes its own canvas: a released context can't be reused.
 */
export function useVoiceShaderLoop(options: {
  readonly hostRef: RefObject<HTMLElement | null>;
  readonly fragment: string;
  readonly width: number;
  readonly height: number;
  /** A change redraws the one still frame (state, theme). */
  readonly stillKey: string;
  /** Draws one still frame and stops, as under Reduce Motion. */
  readonly still?: boolean;
  readonly onFrame: (frame: ShaderFrame) => void;
}) {
  const onFrameRef = useRef(options.onFrame);
  const holdStill = options.still === true;
  const stillRef = useRef(holdStill);
  const stillKeyRef = useRef(options.stillKey);
  const sizeRef = useRef({ width: options.width, height: options.height });
  const wakeRef = useRef<() => void>(() => {});

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the draw loop reads the newest props between renders
  useLayoutEffect(() => {
    onFrameRef.current = options.onFrame;
    const size = sizeRef.current;
    const resized = size.width !== options.width || size.height !== options.height;
    const holdChanged = stillRef.current !== holdStill;
    const changed = resized || holdChanged || stillKeyRef.current !== options.stillKey;
    stillKeyRef.current = options.stillKey;
    stillRef.current = holdStill;
    sizeRef.current = { width: options.width, height: options.height };
    // A running loop picks changes up on its next frame; a stopped one draws once more, or
    // starts again when it no longer holds still.
    const stopped = holdStill || matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (changed && (stopped || holdChanged)) wakeRef.current();
  });

  const { hostRef, fragment } = options;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- owns the WebGL surface and its draw loop
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const canvas = document.createElement("canvas");
    canvas.style.cssText = "position:absolute;inset:0;display:block;width:100%;height:100%";
    host.append(canvas);
    const renderer = createQuad(canvas, fragment);
    if (!renderer) {
      canvas.remove();
      return;
    }
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    let onScreen = true;
    let frame = 0;
    let previous = 0;
    let time = 0;

    const draw = (now: number) => {
      const dt = previous ? Math.min((now - previous) / 1000, 0.05) : 1 / 60;
      previous = now;
      const still = reduced.matches || stillRef.current;
      time += dt;
      renderer.resize(sizeRef.current.width, sizeRef.current.height);
      onFrameRef.current({ quad: renderer.quad, dt, time, still });
      renderer.draw();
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
      wakeRef.current = () => {};
      visibility.disconnect();
      document.removeEventListener("visibilitychange", wake);
      reduced.removeEventListener("change", wake);
      renderer.release();
      canvas.remove();
    };
  }, [hostRef, fragment]);
}

/** Frame-rate independent approach; `rate` is per second. */
export function approach(current: number, target: number, rate: number, dt: number) {
  return current + (target - current) * (1 - Math.exp(-rate * dt));
}

export const clamp01 = (value: number) =>
  Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;

/** Whether an orb draws one still frame: told to hold still (paused), or muted. */
export function voiceOrbHoldsStill(state: string, still: boolean | undefined) {
  return still === true || state === "muted";
}

/** CSS filters for the two tones every orb shares; `toRed` turns the orb's own hue to red. */
export function voiceOrbToneFilter(state: string, toRed = 128): string | undefined {
  if (state === "error") return `hue-rotate(${toRed}deg) saturate(1.5)`;
  if (state === "muted") return "grayscale(0.85) opacity(0.7)";
  return undefined;
}

function subscribeToScheme(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => observer.disconnect();
}

/** Whether the page draws dark (`html.dark`), following theme changes. */
export function useDarkScheme() {
  return useSyncExternalStore(
    subscribeToScheme,
    () => document.documentElement.classList.contains("dark"),
    () => true,
  );
}
