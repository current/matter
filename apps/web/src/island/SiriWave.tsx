import { memo, useEffect, useRef, type CSSProperties } from "react";
import {
  SIRI_WAVE_SHADERS,
  SIRI_WAVE_VARIANT_BY_STATE,
  SIRI_WAVE_VERT,
  siriWaveStretch,
  type SiriWaveVariant,
  type SiriWaveVisualState,
} from "../../../../matter/island/siriWaveShaders";

export type { SiriWaveVariant, SiriWaveVisualState };

export interface SiriWaveCanvasProps {
  readonly variant?: SiriWaveVariant;
  /** Draws this shader in place of the variant's. */
  readonly fragment?: string | undefined;
  readonly width?: number;
  readonly height?: number;
  readonly renderScale?: number;
  readonly paused?: boolean;
  /** Draws one frame and stops, as under Reduce Motion. */
  readonly still?: boolean;
  readonly className?: string;
  readonly style?: CSSProperties;
}

const SiriWaveCanvas = memo(function SiriWaveCanvas({
  variant = "wave",
  fragment,
  width = 160,
  height = width,
  renderScale = 1,
  paused = false,
  still = false,
  className,
  style,
}: SiriWaveCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives WebGL shader canvas while mounted and unpaused
  useEffect(() => {
    if (paused) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    let gl: WebGLRenderingContext | null = null;
    try {
      gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: true });
    } catch {
      gl = null;
    }
    if (!gl) return;

    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type);
      if (!sh) throw new Error("shader alloc failed");
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(sh);
        gl.deleteShader(sh);
        throw new Error(log ?? "shader compile error");
      }
      return sh;
    };

    const prog = gl.createProgram();
    if (!prog) return;
    let vs: WebGLShader | null = null;
    let fs: WebGLShader | null = null;
    try {
      vs = compile(gl.VERTEX_SHADER, SIRI_WAVE_VERT);
      fs = compile(gl.FRAGMENT_SHADER, fragment ?? SIRI_WAVE_SHADERS[variant]);
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      // Bind WebGL's useProgram so React's hook-name lint does not treat it as a hook.
      const activateProgram = gl.useProgram.bind(gl);
      activateProgram(prog);
    } catch {
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      gl.deleteProgram(prog);
      return;
    }

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, "aPos");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    const uRes = gl.getUniformLocation(prog, "iResolution");
    const uTime = gl.getUniformLocation(prog, "iTime");

    const dpr = typeof window !== "undefined" ? Math.min(window.devicePixelRatio || 1, 2) : 1;
    const pxW = Math.max(1, Math.round(width * renderScale * dpr));
    const pxH = Math.max(1, Math.round(height * renderScale * dpr));
    canvas.width = pxW;
    canvas.height = pxH;
    gl.viewport(0, 0, pxW, pxH);

    const reducedMotion =
      still ||
      (typeof window !== "undefined" &&
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true);
    const start = typeof performance !== "undefined" ? performance.now() : Date.now();
    let raf = 0;
    let timer = 0;
    let visible = true;
    let disposed = false;

    const stopLoop = () => {
      if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
      if (timer) {
        window.clearTimeout(timer);
        timer = 0;
      }
    };

    const shouldRun = () =>
      !disposed &&
      !reducedMotion &&
      visible &&
      (typeof document === "undefined" || document.visibilityState !== "hidden");

    // Shader frames repaint on the main thread: wake at ~30 fps rather than every display refresh.
    const draw = (now: number) => {
      raf = 0;
      if (disposed) return;
      // A still frame shows the wave mid-swing and the dots resting evenly on their ring.
      const t = reducedMotion ? (variant === "fluid-dots" ? 0 : 1.2) : (now - start) / 1000;
      gl.uniform2f(uRes, pxW, pxH);
      gl.uniform1f(uTime, t);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (shouldRun()) {
        timer = window.setTimeout(() => {
          timer = 0;
          if (shouldRun()) raf = requestAnimationFrame(draw);
        }, 34);
      }
    };

    const sync = () => {
      if (shouldRun()) {
        if (!raf && !timer) raf = requestAnimationFrame(draw);
      } else {
        stopLoop();
      }
    };

    const observer =
      !reducedMotion && typeof IntersectionObserver !== "undefined"
        ? new IntersectionObserver(([entry]) => {
            visible = entry?.isIntersecting ?? true;
            sync();
          })
        : null;
    observer?.observe(canvas);
    if (!reducedMotion && typeof document !== "undefined") {
      document.addEventListener("visibilitychange", sync);
    }

    draw(start);

    return () => {
      disposed = true;
      stopLoop();
      observer?.disconnect();
      if (!reducedMotion && typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", sync);
      }
      gl.deleteProgram(prog);
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      if (buf) gl.deleteBuffer(buf);
    };
  }, [variant, fragment, width, height, renderScale, paused, still]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={className}
      style={{
        display: "block",
        background: "transparent",
        width,
        height,
        ...style,
      }}
    />
  );
});

export interface SiriWaveVisualProps {
  readonly state: SiriWaveVisualState;
  readonly level: number;
  readonly width?: number;
  readonly height?: number;
  readonly paused?: boolean;
  /** Draws one frame and stops, as under Reduce Motion. */
  readonly still?: boolean;
  /** The wave's and the thinking dots' shaders in place of Lilt's. */
  readonly waveFragment?: string;
  readonly dotsFragment?: string;
  /** The vertical stretch in place of `siriWaveStretch`'s. */
  readonly stretch?: number;
  readonly className?: string;
  readonly style?: CSSProperties;
}

export const SiriWaveVisual = memo(function SiriWaveVisual({
  state,
  level,
  width = 80,
  height = 36,
  paused = false,
  still = false,
  waveFragment,
  dotsFragment,
  stretch,
  className,
  style,
}: SiriWaveVisualProps) {
  const variant = SIRI_WAVE_VARIANT_BY_STATE[state];
  const canvasSize = Math.max(width, height);
  return (
    <div
      aria-hidden="true"
      className={className}
      style={{
        width,
        height,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        overflow: "hidden",
        ...style,
      }}
    >
      {paused ? null : (
        <SiriWaveCanvas
          variant={variant}
          fragment={variant === "wave" ? waveFragment : dotsFragment}
          still={still}
          width={canvasSize}
          height={canvasSize}
          renderScale={0.75}
          style={{
            filter: state === "error" ? "sepia(1) saturate(6) hue-rotate(-40deg)" : undefined,
            opacity: state === "idle" ? 0.6 : state === "connecting" ? 0.75 : 1,
            transform: `scaleY(${stretch ?? siriWaveStretch(state, level)})`,
            transition: "opacity 300ms ease, transform 90ms linear",
          }}
        />
      )}
    </div>
  );
});
