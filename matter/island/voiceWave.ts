// Matter's voice wave. Every surface draws it from this source, and VoiceOrbWaveShader.swift is its
// Metal port: change them together.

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
 * Four lobes of coloured light swing above and below one line and add up to white where they cross.
 * Each vec4 holds one value per lobe: blue, violet, green, orange. Lengths are in points.
 */
export const VOICE_WAVE_FRAG = `precision highp float;
uniform vec4 uFrame;    // width, height, pixels per point, seconds
uniform vec4 uStates;   // how much of: idle, connecting, listening, thinking
uniform vec4 uVoice;    // how much of: speaking, error; loudness: now, held
uniform vec3 uLook;     // on a dark ground, seconds in this state, how far the voice has carried

const float PI = 3.14159265;

// Each lobe's height at t, from -1 to 1 along the line. Every lobe leans its own way and drifts, so
// they part, cross and gather without ever repeating the same picture.
vec4 lobes(float t, float phase){
  vec4 lean = vec4(0.0, 0.55, 2.75, 3.75) + 0.5*sin(uFrame.w*vec4(0.61, 0.47, 0.53, 0.71) + vec4(0.0, 1.7, 3.1, 4.4));
  vec4 size = vec4(1.0, 0.9, 0.94, 0.98);
  return size*cos(t*vec4(3.1, 2.7, 3.3, 2.9) - phase - lean);
}

// Tall in the middle, long and thin at the ends.
float shape(float t){
  float q = max(1.0 - t*t, 0.0);
  return q*q*(0.12 + 0.88*q*q);
}

vec3 dots(vec2 p, float unit){
  float sum = 0.0;
  float halo = 0.0;
  for (int i = 0; i < 5; i++) {
    float n = float(i);
    float turn = uLook.y*(1.05 + 0.13*n) + n*2.51;
    vec2 at = unit*vec2(0.62*cos(turn), 0.27*sin(turn*1.31 + n));
    float r = unit*(0.105 + 0.035*sin(uLook.y*1.9 + n*1.9));
    float d = length(p - at);
    sum += r*r*r*r/max(d*d*d*d, 0.01);
    halo += exp(-d/(unit*0.12));
  }
  return vec3(smoothstep(0.6, 1.5, sum*uStates.w), halo, 0.0);
}

void main(){
  vec2 p = gl_FragCoord.xy/uFrame.z - 0.5*uFrame.xy;
  float reach = 0.5*uFrame.x - 1.0;
  float t = p.x/reach;
  float soft = clamp(min(0.07*uFrame.y, 0.022*uFrame.x), 1.4, 6.0);
  // Its width bounds its height, so the loudest voice still draws a wave and not a ball.
  float tall = min(0.5*uFrame.y - 1.1*soft, 0.16*uFrame.x - 0.9*soft);
  float voice = 0.7*uVoice.z + 0.3*uVoice.w;
  float amp = 1.12*tall*(0.10*uStates.x + 0.50*uStates.y + (0.62 + 0.38*voice)*uStates.z
                  + (0.82 + 0.18*voice)*uVoice.x + 0.75*uVoice.y);
  float phase = mix(PI*uLook.z, 1.1, uVoice.y);

  float env = amp*shape(t);
  vec4 crest = env*lobes(t, phase);
  vec4 slope = (amp*shape(t + 0.5/reach)*lobes(t + 0.5/reach, phase) - crest)*2.0;
  vec4 tilt = sqrt(1.0 + slope*slope);
  // Every lobe rises from one gently swinging thread, so colours meet along a curve, not a flat seam.
  float thread = 0.36*env*sin(t*3.4 - phase + 0.9*sin(uFrame.w*0.43));
  vec4 up = sign(crest - thread);
  vec4 deep = abs(crest - thread);
  // Distance past the crest and below the foot.
  vec4 past = (p.y - crest)*up/tilt;
  vec4 under = (thread - p.y)*up;
  vec4 inside = clamp(0.5 - past*uFrame.z, 0.0, 1.0)*clamp(0.5 - under*uFrame.z, 0.0, 1.0);
  vec4 rise = clamp(1.0 + (p.y - crest)*up/max(deep, 0.5), 0.0, 1.0);
  vec4 there = smoothstep(0.0, 2.5, deep);
  vec4 rim = exp(-past*past/(0.10*soft*soft))*step(under, vec4(0.0));
  vec4 body = there*(inside*(0.46 + 0.34*rise*rise) + 0.6*rim);
  // The glow hugs the crest it leaves, so it takes the wave's outline and never a circle.
  // It is gone before the canvas ends.
  float room = smoothstep(0.0, 1.8*soft, 0.5*uFrame.y - abs(p.y));
  vec4 glow = room*mix(0.6, 1.0, uLook.x)*there*exp(-max(max(past*tilt, under), 0.0)/soft)*(0.24 + 0.14*uVoice.x)*smoothstep(0.0, 0.9*tall, deep)*1.25;
  vec4 lit = body + glow;

  vec3 blue = vec3(0.02, 0.20, 1.0);
  vec3 violet = vec3(0.46, 0.05, 0.95);
  vec3 green = vec3(0.08, 0.74, 0.22);
  vec3 orange = mix(vec3(1.0, 0.52, 0.04), vec3(1.0, 0.10, 0.12), smoothstep(-0.15, 0.4, t));
  blue = mix(blue, vec3(1.0, 0.16, 0.10), uVoice.y);
  violet = mix(violet, vec3(0.95, 0.10, 0.14), uVoice.y);
  green = mix(green, vec3(0.95, 0.72, 0.10), uVoice.y);
  orange = mix(orange, vec3(1.0, 0.55, 0.08), uVoice.y);
  vec3 light = lit.x*blue + lit.y*violet + lit.z*green + lit.w*orange
             + min(body.z, body.w)*mix(vec3(0.7, 0.05, 1.6), vec3(-0.6, 0.5, 1.6), 0.5 + 0.5*sin(t*4.2 + phase))*(1.0 - uVoice.y);

  // The line they swing about, thinning out to nothing.
  float ends = max(1.0 - t*t, 0.0);
  light += vec3(0.75, 0.78, 0.95)*exp(-(p.y - thread)*(p.y - thread)/(0.10*soft*soft))*0.75*ends*ends*(1.0 - uStates.w);
  light = mix(light, vec3(dot(light, vec3(0.33))), 0.6*uStates.x);
  if (uStates.w > 0.002) {
    vec3 d = dots(p, 0.5*uFrame.y);
    light = light*(1.0 - uStates.w) + vec3(2.2)*d.x*smoothstep(0.05, 0.5, uStates.w) + uStates.w*vec3(0.10, 0.10, 0.14)*d.y;
  }

  light = 1.0 - exp(-2.0*max(light, 0.0));
  float a = max(max(light.r, light.g), light.b);
  vec3 hue = light/max(a, 0.001);
  // White light can't show on a white page, so there it turns to a pale violet grey.
  float pale = min(min(hue.r, hue.g), hue.b);
  vec3 page = mix(hue*mix(0.90, 1.0, uVoice.y), 0.62 + 0.30*hue, smoothstep(0.55, 0.95, pale));
  page = mix(page, vec3(0.50, 0.47, 1.0), uStates.w);
  // Muted is one thin line, so on a page it needs an ink of its own to be seen.
  page = mix(page, vec3(0.44, 0.44, 0.49), 0.9*uStates.x);
  vec3 colour = mix(page, hue, uLook.x);
  a *= smoothstep(0.0, 0.10, 1.0 - abs(t));
  // Soft light over a wide area would band without a little grain.
  a = clamp(a + step(0.004, a)*(fract(52.98*fract(dot(gl_FragCoord.xy, vec2(0.0671, 0.00584)))) - 0.5)/255.0, 0.0, 1.0);
  gl_FragColor = vec4(colour*a, a);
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

  /** Turns loudness and state into the shader's values, one frame at a time. */
  function createMotion() {
    const weights = STATES.map(() => 0);
    const speeds = STATES.map(() => 0);
    let breath = 0;
    let since = 0;
    let travel = 0;
    let now = 0;
    let held = 0;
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
      // At rest the dots stand spread out.
      if (rest || input.still) since = 1.2;
      else since = shown === input.state ? since + dt : 0;
      shown = input.state;
      if (input.still) {
        now = held = input.state === "speaking" ? 0.45 : 0;
        travel = 0.4;
      } else {
        if (!rest) breath += dt;
        now = follow(now, goal, 42, 11);
        held = follow(held, goal, 14, 3.2);
        // The louder the voice, the faster it carries; the lobes meet again at 2.
        if (!rest) travel = (travel + dt * (0.75 + 0.9 * now)) % 2;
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
        weights,
        now,
        held,
        breath,
        since,
        travel,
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
        context.uniform3f(uniforms.look, dark ? 1 : 0, frame.since, frame.travel);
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
