// Matter's voice wave: one quiet line that parts into finer lines around the voice. Every surface
// draws it from this source, and VoiceOrbWaveShader.swift is its Metal port: change them together.

export type VoiceWaveState =
  | "idle"
  | "connecting"
  | "listening"
  | "thinking"
  | "speaking"
  | "error";

export const VOICE_WAVE_VERT =
  "attribute vec2 aPos; void main(){ gl_Position=vec4(aPos,0.0,1.0); }";

/**
 * Lengths are in points. The middle of the line is now, and what was heard runs out along it.
 * Listening draws open lines; speaking fills the core and leaves the outer line cut free of it;
 * thinking sends one swell back and forth; connecting is only the line's points; an error breaks
 * the line and colours it, the one state that has a colour.
 */
export const VOICE_WAVE_FRAG = `precision highp float;
uniform vec4 uFrame;    // width, height, pixels per point, seconds
uniform vec4 uStates;   // how much of: idle, connecting, listening, thinking
uniform vec4 uVoice;    // how much of: speaking, error; loudness: now, held
uniform vec2 uLook;     // on a dark ground, seconds in this state
uniform vec4 uTrail[2]; // loudness from now (the middle) to 0.6 s ago (the ends)

float cover(float d){ return clamp(0.5 - d*uFrame.z, 0.0, 1.0); }
float bell(float t){ return exp(-t*t); }

// A cubic spline through the trail, so what was heard moves out without steps.
vec4 spline(vec4 t){
  vec4 outer = max(2.0 - abs(t), 0.0);
  vec4 inner = max(1.0 - abs(t), 0.0);
  return (outer*outer*outer - 4.0*inner*inner*inner)/6.0;
}

float trail(float at){
  return dot(uTrail[0], spline(at - vec4(0.0, 1.0, 2.0, 3.0)))
       + dot(uTrail[1], spline(at - vec4(4.0, 5.0, 6.0, 7.0)));
}

float swell(float x, float reach){
  float d = abs(x)/reach;
  float v = bell(d/0.32)*(0.65*uVoice.z + 0.35*uVoice.w)
          + bell(d/0.50)*0.5*trail(min(d, 1.0)*7.0)*smoothstep(0.0, 0.5, d);
  v = (1.0 - exp(-0.9*v))/0.5934;
  float open = (0.15 + 0.015*sin(uFrame.w*1.7))*uStates.z + 0.2*uVoice.x;
  float h = (v*(1.0 - open) + open*bell(d/0.34))*(uStates.z + uVoice.x);
  return h + 0.46*bell((x - sin(uLook.y*2.1)*reach*0.56)/(reach*0.2))*uStates.w;
}

void main(){
  vec2 p = gl_FragCoord.xy/uFrame.z - 0.5*uFrame.xy;
  float reach = 0.5*uFrame.x - 1.0;
  float height = min(0.5*uFrame.y - 1.5, 0.33*uFrame.x);
  float big = smoothstep(24.0, 120.0, uFrame.y);
  float stroke = mix(0.6, 1.2, big);
  float d = abs(p.x)/reach;

  float y = abs(p.y + sign(p.x)*mix(1.5, 5.0, big)*uVoice.y);
  float h = height*swell(p.x, reach);
  // The empty ground above the lines needs no slope.
  float slope = y > h + 8.0 ? 0.0 : (height*swell(p.x + 0.5, reach) - h)*2.0;
  float a = 0.0;
  for (int i = 0; i < 3; i++) {
    float k = 1.0 - 0.36*float(i);
    float away = (y - h*k)/sqrt(1.0 + slope*slope*k*k);
    a = max(a, cover(abs(away) - stroke)*(1.0 - 0.24*float(i)*(1.0 - uVoice.x)));
    if (i == 1) a = max(a, cover(away)*uVoice.x);
  }
  a *= mix(1.0, smoothstep(0.08, 0.08 + 1.0/reach, d), uVoice.y);

  if (uStates.y > 0.0) {
    float pitch = max(5.0, 0.055*uFrame.x);
    float at = floor(p.x/pitch + 0.5)*pitch;
    float lit = 0.28 + 0.72*pow(0.5 + 0.5*cos(abs(at)/reach*4.2 - uLook.y*4.6), 3.0);
    a = mix(a, cover(length(vec2(p.x - at, p.y)) - 1.8*stroke)*lit, uStates.y);
  }

  a *= (1.0 - smoothstep(0.74, 1.0, d))*(1.0 - 0.5*uStates.x);
  vec3 ink = mix(vec3(0.102, 0.102, 0.11), vec3(0.961, 0.961, 0.969), uLook.x);
  vec3 red = mix(vec3(0.769, 0.137, 0.106), vec3(1.0, 0.373, 0.341), uLook.x);
  gl_FragColor = vec4(mix(ink, red, uVoice.y)*a, a);
}`;

export interface VoiceWaveInput {
  readonly state: VoiceWaveState;
  /** 0 to 1. */
  readonly level: number;
  /** One settled frame, as under Reduce Motion. */
  readonly still: boolean;
  /** Eases into the state and stops there. Idle and error always do. */
  readonly rest?: boolean;
  /** The ground behind it is dark. */
  readonly dark: boolean;
}

/**
 * The motion and the WebGL that draw the wave. The Island embeds this by source, so it keeps no
 * imports or outer references.
 */
export function voiceWaveRuntime(vert: string, frag: string) {
  const STATES = ["idle", "connecting", "listening", "thinking", "speaking", "error"] as const;
  const NODES = 8;
  const TRAIL_SECONDS = 0.6;

  /** Turns loudness and state into the shader's values, one frame at a time. */
  function createMotion() {
    const trail = new Float32Array(NODES);
    const weights = STATES.map(() => 0);
    const speeds = STATES.map(() => 0);
    let heard: Array<{ at: number; level: number }> = [];
    let clock = 0;
    let breath = 0;
    let since = 0;
    let now = 0;
    let held = 0;
    let past = 0;
    let peak = 0;
    let trough = 0;
    let shown: VoiceWaveState | null = null;

    function step(dt: number, input: Omit<VoiceWaveInput, "dark">) {
      const voiced = input.state === "listening" || input.state === "speaking";
      const level = Math.min(1, Math.max(0, input.level || 0));
      const follow = (from: number, to: number, up: number, down: number) =>
        from + (to - from) * (1 - Math.exp(-(to > from ? up : down) * dt));
      // Meters arrive smoothed, so a syllable is read against how loud the voice has lately been.
      peak = follow(peak, level, 60, 0.8);
      trough = Math.min(follow(trough, level, 1.2, 30), 0.8 * peak);
      const beat = peak > 0 ? Math.min(1, Math.max(0, (level - trough) / (peak - trough))) : 0;
      // Room noise stays silent, and quiet speech is lifted.
      const goal = voiced
        ? Math.min(1, Math.max(0, (level - 0.02) / 0.06)) *
          (0.14 + 0.86 * Math.pow(level, 0.72)) *
          (0.35 + 0.65 * beat)
        : 0;
      const settle = input.still || shown === null;
      const rest = input.rest === true || input.state === "idle" || input.state === "error";
      // At rest the thinking swell stands off the middle, where no voice would put it.
      if (rest || input.still) since = 1.2;
      else since = shown === input.state ? since + dt : 0;
      shown = input.state;
      if (input.still) {
        now = held = past = input.state === "speaking" ? 0.45 : 0;
        heard = [];
        trail.fill(past);
      } else {
        clock += dt;
        if (!rest) breath += dt;
        now = follow(now, goal, 42, 11);
        held = follow(held, goal, 14, 3.2);
        past = follow(past, now, 45, 45);
        heard.unshift({ at: clock, level: past });
        while (heard.length > 2 && heard[heard.length - 2]!.at < clock - TRAIL_SECONDS) heard.pop();
        let i = 0;
        for (let node = 0; node < NODES; node += 1) {
          const at = clock - (node / (NODES - 1)) * TRAIL_SECONDS;
          while (i < heard.length - 1 && heard[i + 1]!.at > at) i += 1;
          const newer = heard[i]!;
          const older = heard[i + 1] ?? newer;
          const part = newer.at > older.at ? (newer.at - at) / (newer.at - older.at) : 0;
          trail[node] = newer.level + (older.level - newer.level) * Math.min(1, Math.max(0, part));
        }
      }
      let moving = false;
      STATES.forEach((state, index) => {
        const target = state === input.state ? 1 : 0;
        // A critically damped spring, solved exactly so a slow frame can't overshoot.
        const decay = Math.exp(-16 * dt);
        const off = weights[index]! - target;
        const push = speeds[index]! + 16 * off;
        weights[index] = settle ? target : target + (off + push * dt) * decay;
        speeds[index] = settle ? 0 : (speeds[index]! - 16 * push * dt) * decay;
        if (Math.abs(weights[index]! - target) > 0.002) moving = true;
      });
      return {
        trail,
        weights,
        now,
        held,
        breath,
        since,
        /** Nothing will change until the input does. */
        settled: input.still || (rest && !moving && held < 0.002 && now < 0.002),
      };
    }
    return { step };
  }

  function createPainter(canvas: HTMLCanvasElement) {
    let gl: WebGLRenderingContext | null = null;
    try {
      gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: false });
    } catch {
      gl = null;
    }
    if (!gl) return null;
    const context = gl;
    const program = context.createProgram();
    for (const [type, source] of [
      [context.VERTEX_SHADER, vert],
      [context.FRAGMENT_SHADER, frag],
    ] as const) {
      const shader = context.createShader(type);
      if (!shader) return null;
      context.shaderSource(shader, source);
      context.compileShader(shader);
      context.attachShader(program, shader);
      context.deleteShader(shader);
    }
    context.bindAttribLocation(program, 0, "aPos");
    context.linkProgram(program);
    if (!context.getProgramParameter(program, context.LINK_STATUS)) return null;
    // Bound, so React's hook lint does not take it for a hook.
    const activate = context.useProgram.bind(context);
    activate(program);
    const buffer = context.createBuffer();
    context.bindBuffer(context.ARRAY_BUFFER, buffer);
    context.bufferData(
      context.ARRAY_BUFFER,
      new Float32Array([-1, -1, 3, -1, -1, 3]),
      context.STATIC_DRAW,
    );
    context.enableVertexAttribArray(0);
    context.vertexAttribPointer(0, 2, context.FLOAT, false, 0, 0);
    const at = (name: string) => context.getUniformLocation(program, name);
    const uniforms = {
      frame: at("uFrame"),
      states: at("uStates"),
      voice: at("uVoice"),
      look: at("uLook"),
      trail: at("uTrail"),
    };
    return {
      draw(frame: ReturnType<ReturnType<typeof createMotion>["step"]>, dark: boolean) {
        const scale = Math.min(window.devicePixelRatio || 1, 2);
        const width = canvas.clientWidth || 1;
        const height = canvas.clientHeight || 1;
        const pxWidth = Math.max(1, Math.round(width * scale));
        const pxHeight = Math.max(1, Math.round(height * scale));
        if (canvas.width !== pxWidth || canvas.height !== pxHeight) {
          canvas.width = pxWidth;
          canvas.height = pxHeight;
        }
        const [idle, connecting, listening, thinking, speaking, error] = frame.weights as [
          number,
          number,
          number,
          number,
          number,
          number,
        ];
        context.viewport(0, 0, pxWidth, pxHeight);
        context.uniform4f(uniforms.frame, width, height, scale, frame.breath);
        context.uniform4f(uniforms.states, idle, connecting, listening, thinking);
        context.uniform4f(uniforms.voice, speaking, error, frame.now, frame.held);
        context.uniform2f(uniforms.look, dark ? 1 : 0, frame.since);
        context.uniform4fv(uniforms.trail, frame.trail);
        context.drawArrays(context.TRIANGLES, 0, 3);
      },
      dispose() {
        context.deleteBuffer(buffer);
        context.deleteProgram(program);
      },
    };
  }

  /**
   * Draws `read()` into the canvas about 30 times a second, only while it is on screen, and stops
   * once nothing moves. Call `wake` when the input changes.
   */
  function play(canvas: HTMLCanvasElement, read: () => VoiceWaveInput) {
    const painter = createPainter(canvas);
    if (!painter) return null;
    const motion = createMotion();
    let raf = 0;
    let timer = 0;
    let last = 0;
    let onScreen = true;
    let stillKey = "";

    const stop = () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      raf = 0;
      timer = 0;
    };
    const draw = (time: number) => {
      raf = 0;
      const input = read();
      const key = input.still
        ? [input.state, input.dark, canvas.clientWidth, canvas.clientHeight].join()
        : "";
      if (key !== "" && key === stillKey) return;
      stillKey = key;
      const dt = last === 0 ? 1 / 30 : Math.min(0.1, Math.max(0, (time - last) / 1000));
      const frame = motion.step(dt, input);
      painter.draw(frame, input.dark);
      last = frame.settled ? 0 : time;
      if (frame.settled) return;
      // Ends just before the 33 ms refresh, so nothing wakes for the display's frames between.
      timer = window.setTimeout(() => {
        timer = 0;
        wake();
      }, 26);
    };
    const wake = () => {
      if (!onScreen || document.visibilityState === "hidden") {
        stop();
        last = 0;
      } else if (raf === 0 && timer === 0) {
        raf = requestAnimationFrame(draw);
      }
    };
    const observer =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver((entries) => {
            onScreen = entries[entries.length - 1]?.isIntersecting ?? true;
            wake();
          });
    observer?.observe(canvas);
    document.addEventListener("visibilitychange", wake);
    draw(performance.now());

    return {
      wake,
      dispose() {
        stop();
        observer?.disconnect();
        document.removeEventListener("visibilitychange", wake);
        painter.dispose();
      },
    };
  }

  return { createMotion, play };
}
