// The press: prints a photograph as a halftone. Each <canvas data-tone> names a small grey
// picture; one shader turns its tones into dots or swelling lines at the screen's own resolution,
// so the print is as fine as the display. Colour in the picture (the one amber thing) prints amber.

const VERTEX = `#version 300 es
in vec2 p; void main() { gl_Position = vec4(p, 0., 1.); }`;

const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D a, b;
uniform vec2 size, pointer;
uniform vec4 crop;
uniform vec3 ink;
uniform vec2 fade, levels;
uniform float pitch, angle, line, turn, mixed, shown, time, live, swell, amber, scale, smooth_, keen, strict, base;
uniform vec3 tint;
uniform float ropes[8];
uniform float drift[9];
uniform float lanes;
out vec4 color;

vec3 tone(vec2 uv, float soft) {
  if (lanes > 0.5) {
    int lane = 0;
    float rope = 1.;
    for (int i = 0; i < 8; i++) { if (uv.y > ropes[i]) lane = i + 1; rope = min(rope, abs(uv.y - ropes[i])); }
    if (rope > .009 && lane > 0) {
      float s = mod(uv.x + drift[lane], .94);
      vec3 here = textureLod(a, vec2(s, uv.y), soft).rgb;
      return s < .06 ? mix(textureLod(a, vec2(s + .94, uv.y), soft).rgb, here, s / .06) : here;
    }
  }
  vec3 c = textureLod(a, uv, soft).rgb;
  return mixed > 0. ? mix(c, textureLod(b, uv, soft).rgb, mixed) : c;
}

void main() {
  vec2 px = vec2(gl_FragCoord.x, size.y - gl_FragCoord.y);
  vec2 at = px / size;
  vec2 uv = crop.xy + at * crop.zw;
  vec3 c = tone(uv, base);
  // In a picture of the app, only amber prints amber; its reds and corals print as ink.
  float hot = smoothstep(.16, .3, c.r - c.b);
  if (strict > .5) hot *= step(c.b, .36 * c.r) * step(.5 * c.r, c.g);
  const vec3 grey = vec3(.299, .587, .114);
  float light = dot(c, grey);
  // Flat tones are read from a softened picture, so their dots stay round; edges stay sharp.
  float even = dot(tone(uv, base + smooth_), grey);
  light = mix(even, light, clamp(abs(light - even) * 5. - .25, 0., 1.) * keen + 1. - keen);
  light = clamp((light - levels.x) / (levels.y - levels.x), 0., 1.);
  float cover = turn > .5 ? light : 1. - light;
  vec2 q = px / scale;
  cover += live * .07 * sin(q.x * .011 + time * .9) * sin(q.y * .017 - time * .7) * cover;
  cover += swell * .5 * exp(-dot(q - pointer, q - pointer) / 5200.) * (.25 + cover);
  cover *= smoothstep(0., fade.x + 1e-4, at.y) * smoothstep(0., fade.y + 1e-4, 1. - at.y);
  // Amber that is switched off is ink again.
  cover = min(1., cover + hot * (1. - amber) * .5);
  // One bird named by its place on the wire, without the wire on either side of it.
  float along = uv.x - tint.x;
  float body = abs(uv.y - .64) < .024 ? step(-.013, along) * step(along, .02) : step(abs(along), tint.y);
  float named = tint.z * smoothstep(.2, .4, cover) * body;
  hot = max(hot * amber, named);
  cover = mix(cover, max(cover, .82), hot);
  float wet = clamp(shown * 1.6 - at.y * .6, 0., 1.);
  cover *= wet;
  mat2 spin = mat2(cos(angle), sin(angle), -sin(angle), cos(angle));
  vec2 g = spin * px / (pitch * scale);
  float dots = .5 + .25 * (cos(6.28318 * g.x) + cos(6.28318 * g.y));
  float bars = 1. - abs(fract(g.y) - .5) * 2.;
  float t = line > .5 ? bars : dots;
  float w = line > .5 ? 1.4 / (pitch * scale) : 1.25 / (pitch * scale);
  float on = smoothstep(-w, w, t - 1. + cover) * smoothstep(.01, .05, cover);
  color = vec4(mix(ink, vec3(.961, .647, .141), hot), 1.) * on;
}`;

const UNIFORMS =
  `a b size pointer crop ink fade levels pitch angle line turn mixed shown time live swell
  amber scale ropes drift lanes smooth_ keen strict base tint`.split(/\s+/);

function press(canvas) {
  const gl = canvas.getContext("webgl2", { premultipliedAlpha: true, antialias: false });
  if (!gl) return null;
  const program = gl.createProgram();
  for (const [kind, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ]) {
    const shader = gl.createShader(kind);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(gl.getAttribLocation(program, "p"), 2, gl.FLOAT, false, 0, 0);
  const at = Object.fromEntries(
    UNIFORMS.map((name) => [name, gl.getUniformLocation(program, name)]),
  );
  const textures = new Map();
  const texture = (image) => {
    if (!textures.has(image)) {
      const made = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, made);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, image);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      textures.set(image, made);
    }
    return textures.get(image);
  };
  return (width, height, images, values) => {
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    gl.viewport(0, 0, width, height);
    for (const [unit, image] of [images[0], images[1] ?? images[0]].entries()) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, texture(image));
    }
    gl.uniform1i(at.a, 0);
    gl.uniform1i(at.b, 1);
    gl.uniform2f(at.size, width, height);
    for (const [name, value] of Object.entries(values)) {
      if (!Array.isArray(value)) gl.uniform1f(at[name], value);
      else if (value.length > 4) gl.uniform1fv(at[name], value);
      else gl[`uniform${value.length}fv`](at[name], value);
    }
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
}

const calm = matchMedia("(prefers-reduced-motion: reduce)");
const load = (url) =>
  new Promise((done, fail) => {
    const image = new Image();
    image.addEventListener("load", () => done(image));
    image.addEventListener("error", fail);
    image.src = url;
  });

let shared;
/** Prints every canvas on the page and returns them by name, for a script that moves one. */
export function openPress() {
  const prints = {};
  for (const canvas of document.querySelectorAll("canvas[data-tone]")) {
    const data = canvas.dataset;
    const numbers = (text, or) => (text ? text.split(" ").map(Number) : or);
    const live = data.live !== undefined;
    let draw;
    if (live) draw = press(canvas);
    else {
      shared ??= { canvas: document.createElement("canvas") };
      shared.draw ??= press(shared.canvas);
      draw = shared.draw;
    }
    if (!draw) {
      // No WebGL here: the printed copy that also serves readers without JavaScript.
      const copy = canvas.parentElement.querySelector("noscript");
      if (copy) canvas.outerHTML = copy.textContent;
      continue;
    }
    const plate = {
      canvas,
      focus: numbers(data.focus, [0.5, 0.5]),
      zoom: Number(data.zoom ?? 1),
      seen: false,
      shown: calm.matches ? 1 : 0,
      drift: numbers(data.drift, Array(9).fill(0)),
      values: {
        ink: numbers(data.ink, [0.04, 0.04, 0.04]),
        fade: numbers(data.fade, [0, 0]),
        levels: numbers(data.levels, [0, 1]),
        pitch: Number(data.pitch ?? 4),
        angle: (Number(data.angle ?? 45) * Math.PI) / 180,
        line: data.screen === "line" ? 1 : 0,
        turn: data.turn === undefined ? 0 : 1,
        mixed: 0,
        time: 0,
        live: live ? 1 : 0,
        swell: 0,
        amber: 1,
        smooth_: Number(data.soft ?? 0),
        keen: data.soft ? 1 : 0,
        strict: data.strict === undefined ? 0 : 1,
        tint: [0, 0, 0],
        pointer: [-999, -999],
        lanes: data.ropes ? 1 : 0,
        ropes: numbers(data.ropes, Array(8).fill(0)),
      },
      images: [],
      box: [0, 0],
    };
    prints[data.name ?? data.tone] = plate;
    let wantSwell = 0;
    let last = 0;
    let running = 0;

    plate.crop = () => {
      const [width, height] = plate.box;
      const [image] = plate.images;
      const cover = Math.max(width / image.width, height / image.height) * plate.zoom;
      const span = [width / cover / image.width, height / cover / image.height];
      return [(1 - span[0]) * plate.focus[0], (1 - span[1]) * plate.focus[1], ...span];
    };
    plate.paint = () => {
      const [width, height] = plate.box;
      if (!plate.images.length || !width || !height) return;
      const scale = Math.min(devicePixelRatio || 1, 2);
      const w = Math.round(width * scale);
      const h = Math.round(height * scale);
      const crop = plate.crop();
      draw(w, h, plate.images, {
        ...plate.values,
        shown: 1 - (1 - plate.shown) ** 3,
        drift: plate.drift,
        crop,
        base: Math.max(0, Math.log2((crop[2] * plate.images[0].width) / w)),
        scale,
      });
      if (live) return;
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
      const flat = canvas.getContext("2d");
      flat.clearRect(0, 0, w, h);
      flat.drawImage(shared.canvas, 0, 0);
    };
    const frame = (now) => {
      running = 0;
      if (!plate.seen || document.hidden || !plate.images.length) return;
      if (now - last < 40) return go();
      const step = Math.min((now - last) / 1000, 0.1);
      last = now;
      plate.shown = calm.matches ? 1 : Math.min(1, plate.shown + step);
      plate.values.swell += (wantSwell - plate.values.swell) * 0.22;
      if (Math.abs(wantSwell - plate.values.swell) < 0.01) plate.values.swell = wantSwell;
      if (live && !calm.matches) {
        plate.values.time += step;
        plate.step?.(step);
      }
      plate.paint();
      if ((live && !calm.matches) || plate.shown < 1 || wantSwell || plate.values.swell) go();
    };
    const go = () => (running ||= requestAnimationFrame(frame));
    plate.go = go;

    new ResizeObserver(([entry]) => {
      plate.box = [entry.contentRect.width, entry.contentRect.height];
      plate.moved?.();
      if (plate.shown > 0) plate.paint();
      go();
    }).observe(canvas);
    let asked = false;
    new IntersectionObserver(
      ([entry]) => {
        plate.seen = entry.isIntersecting;
        if (!plate.seen) return;
        if (!asked) {
          asked = true;
          Promise.all(data.tone.split(" ").map(load)).then((images) => {
            plate.images = images;
            plate.moved?.();
            go();
          });
        }
        go();
      },
      { rootMargin: "320px" },
    ).observe(canvas);
    document.addEventListener("visibilitychange", go);
    if (!calm.matches && matchMedia("(hover: hover)").matches) {
      const field = canvas.closest("[data-touch]") ?? canvas;
      field.addEventListener("pointermove", (event) => {
        const box = canvas.getBoundingClientRect();
        plate.values.pointer = [event.clientX - box.left, event.clientY - box.top];
        wantSwell = 1;
        go();
      });
      field.addEventListener("pointerleave", () => {
        wantSwell = 0;
        go();
      });
    }
  }
  return prints;
}
