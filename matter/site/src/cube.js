// The page's one moving thing: the logo, a cube with a speech cutout. The app sits in the cutout,
// and scrolling turns the cube through its six faces, one picture each. It is drawn by a single
// fragment shader, only while something changes. Without WebGL 2, or with reduced motion, the
// first cube is a picture and the rest stay ordinary images in the page.

const VERTEX = `#version 300 es
in vec2 corner; uniform vec2 view, center; uniform float reach; out vec2 at;
void main() {
  at = corner * reach;
  vec2 px = center + at * vec2(1, -1);
  gl_Position = vec4(px / view * vec2(2, -2) + vec2(-1, 1), 0, 1);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec2 at; out vec4 color;
uniform float half_, round_, tail, pixel, dark;
uniform vec4 inset;      // left, top, right, bottom of the cutout, in face widths
uniform mat3 turn;       // from the screen into the cube
uniform mat3 faces[6];   // each face's right, down and outward axes
uniform float open[6];   // how far each face's cutout is open
uniform sampler2D pictures[6];
uniform vec3 shade, lit, paper;
uniform float blank;     // 1 when the cutout shows the page through it, as the logo does

// Where a straight ray meets a rounded box (after Inigo Quilez). -1 when it misses.
float meet(vec3 ro, vec3 rd, vec3 size, float rad) {
  vec3 flat_ = abs(rd);
  if (max(max(flat_.x, flat_.y), flat_.z) > 0.99999) {
    // Head on, the corners' own maths runs out of precision: the outline is a rounded square.
    vec3 off = max(abs(ro) - size, 0.0) * step(flat_, vec3(0.5));
    if (length(off) > rad) return -1.0;
  }
  vec3 m = 1.0 / rd, n = m * ro, k = abs(m) * (size + rad);
  vec3 t1 = -n - k, t2 = -n + k;
  float tN = max(max(t1.x, t1.y), t1.z), tF = min(min(t2.x, t2.y), t2.z);
  if (tN > tF || tF < 0.0) return -1.0;
  float t = tN;
  vec3 pos = ro + t * rd, s = sign(pos);
  ro *= s; rd *= s; pos *= s;
  pos -= size; pos = max(pos.xyz, pos.yzx);
  if (min(min(pos.x, pos.y), pos.z) < 0.0) return t;
  vec3 oc = ro - size, dd = rd * rd, oo = oc * oc, od = oc * rd;
  float ra2 = rad * rad;
  t = 1e20;
  float b = od.x + od.y + od.z, c = oo.x + oo.y + oo.z - ra2, h = b * b - c;
  if (h > 0.0) t = -b - sqrt(h);
  for (int i = 0; i < 3; i++) {
    int j = (i + 1) % 3, l = (i + 2) % 3;
    float a = dd[j] + dd[l]; b = od[j] + od[l]; c = oo[j] + oo[l] - ra2; h = b * b - a * c;
    if (h > 0.0) {
      h = (-b - sqrt(h)) / a;
      if (h > 0.0 && h < t && abs(ro[i] + rd[i] * h) < size[i]) t = h;
    }
  }
  return t > 1e19 ? -1.0 : t;
}
float box(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
float cross2(vec2 a, vec2 b) { return a.x * b.y - a.y * b.x; }
float triangle(vec2 p, vec2 a, vec2 b, vec2 c) {
  vec2 e0 = b - a, e1 = c - b, e2 = a - c, v0 = p - a, v1 = p - b, v2 = p - c;
  vec2 q0 = v0 - e0 * clamp(dot(v0, e0) / dot(e0, e0), 0.0, 1.0);
  vec2 q1 = v1 - e1 * clamp(dot(v1, e1) / dot(e1, e1), 0.0, 1.0);
  vec2 q2 = v2 - e2 * clamp(dot(v2, e2) / dot(e2, e2), 0.0, 1.0);
  float s = sign(cross2(e0, e2));
  vec2 d = min(min(vec2(dot(q0, q0), s * cross2(v0, e0)), vec2(dot(q1, q1), s * cross2(v1, e1))),
               vec2(dot(q2, q2), s * cross2(v2, e2)));
  return -sqrt(d.x) * sign(d.y);
}
// The mark's cutout: a rounded window with the tail of a speech bubble at its inner corner.
float cutout(vec2 uv) {
  vec2 a = inset.xy, b = 1.0 - inset.zw;
  float d = box(uv - (a + b) * 0.5, (b - a) * 0.5, mix(0.014, 0.05, tail));
  if (tail > 0.001) {
    vec2 tip = vec2(b.x - 0.026, b.y + 0.12 * tail);
    d = min(d, triangle(uv, vec2(b.x - 0.19, b.y - 0.03), tip, vec2(b.x - 0.014, b.y - 0.06)) - 0.012 * tail);
  }
  return d;
}
vec3 picture(int k, vec2 uv, vec2 dx, vec2 dy) {
  if (k == 0) return textureGrad(pictures[0], uv, dx, dy).rgb;
  if (k == 1) return textureGrad(pictures[1], uv, dx, dy).rgb;
  if (k == 2) return textureGrad(pictures[2], uv, dx, dy).rgb;
  if (k == 3) return textureGrad(pictures[3], uv, dx, dy).rgb;
  if (k == 4) return textureGrad(pictures[4], uv, dx, dy).rgb;
  return textureGrad(pictures[5], uv, dx, dy).rgb;
}
void main() {
  vec3 look = normalize(turn * vec3(2e-4, 3e-4, -1)), size = vec3(half_ - round_);
  float covered = 0.0, near = -1.0;
  vec3 from = vec3(0);
  // Four samples a pixel keep the outline smooth.
  for (int i = 0; i < 4; i++) {
    vec2 o = (i == 0 ? vec2(-.125, -.375) : i == 1 ? vec2(.375, -.125) : i == 2 ? vec2(-.375, .125) : vec2(.125, .375)) * pixel;
    vec3 ro = turn * vec3(at + o, half_ * 4.0);
    float t = meet(ro, look, size, round_);
    if (t > 0.0) { covered += 0.25; near = t; from = ro; }
  }
  if (covered == 0.0) { color = vec4(0); return; }
  vec3 p = from + look * near;
  vec3 n = normalize(sign(p) * max(abs(p) - size, 0.0) + sign(p) * 1e-5);
  vec3 seen = n * turn; // back to the screen
  float light = clamp(dot(seen, normalize(vec3(-0.42, 0.8, 0.5))), 0.0, 1.0);
  float edge = pow(clamp(1.0 - max(max(abs(n.x), abs(n.y)), abs(n.z)), 0.0, 1.0) * 3.0, 2.2);
  vec3 body = mix(shade, lit, light) + edge * light * mix(0.16, 0.03, dark);
  for (int k = 0; k < 6; k++) {
    if (open[k] < 0.002 || dot(n, faces[k][2]) < 0.6) continue;
    vec2 uv = vec2(dot(p, faces[k][0]), dot(p, faces[k][1])) / (2.0 * half_) + 0.5;
    // One pixel's step across this face, the same everywhere since the view has no perspective.
    vec3 sx = turn * vec3(pixel, 0, 0), sy = turn * vec3(0, pixel, 0), out_ = faces[k][2];
    sx -= look * dot(sx, out_) / dot(look, out_); sy -= look * dot(sy, out_) / dot(look, out_);
    vec2 dx = vec2(dot(sx, faces[k][0]), dot(sx, faces[k][1])) / (2.0 * half_);
    vec2 dy = vec2(dot(sy, faces[k][0]), dot(sy, faces[k][1])) / (2.0 * half_);
    float wide = 1.0 - inset.x - inset.z;
    float soft = max(length(dx), length(dy)) * 0.75;
    float hole = 1.0 - smoothstep(-soft, soft, cutout(uv));
    vec3 shown = picture(k, (uv - inset.xy) / wide, dx / wide, dy / wide);
    shown = mix(shown, paper, blank);
    if (blank < 1.0) shown *= mix(1.0, 0.90, (1.0 - abs(seen.z)) * 0.6);
    body = mix(body, shown, hole * open[k]);
  }
  color = vec4(body, 1.0) * covered;
}`;

// Quaternions as [x, y, z, w].
const multiply = ([a, b, c, d], [e, f, g, h]) => [
  d * e + a * h + b * g - c * f,
  d * f - a * g + b * h + c * e,
  d * g + a * f - b * e + c * h,
  d * h - a * e - b * f - c * g,
];
const about = (axis, degrees) => {
  const half = (degrees * Math.PI) / 360;
  return [0, 1, 2].map((index) => (index === axis ? Math.sin(half) : 0)).concat(Math.cos(half));
};
const slerp = (from, to, t) => {
  let cos = from.reduce((sum, value, index) => sum + value * to[index], 0);
  const end = cos < 0 ? to.map((value) => -value) : to;
  cos = Math.min(1, Math.abs(cos));
  const angle = Math.acos(cos);
  if (angle < 1e-4) return end;
  const [a, b] = [Math.sin((1 - t) * angle), Math.sin(t * angle)].map((x) => x / Math.sin(angle));
  return from.map((value, index) => a * value + b * end[index]);
};
/** Rows of the rotation, so row i is the cube's own direction for screen axis i. */
const rows = ([x, y, z, w]) => [
  [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
  [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
  [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
];
const mix = (a, b, t) => a + (b - a) * t;
const clamp = (value) => Math.min(1, Math.max(0, value));
/** The smaller of two numbers, eased over `soft` where they meet. Never more than either. */
const lesser = (a, b, soft) => {
  const meet = Math.max(0, soft - Math.abs(a - b)) / soft;
  return Math.min(a, b) - (meet * meet * soft) / 4;
};
const ease = (t) => t * t * t * (t * (6 * t - 15) + 10);

const X = 0;
const Y = 1;
// The right face comes round, then the top tips forward, by turns: six faces, five moves.
const FRONT = [about(Y, 0)];
for (const [axis, degrees] of [
  [Y, -90],
  [X, 90],
  [Y, -90],
  [X, 90],
  [Y, -90],
])
  FRONT.push(multiply(about(axis, degrees), FRONT.at(-1)));
const FACES = FRONT.flatMap((pose) => {
  const [right, up, out] = rows(pose);
  return [...right, ...up.map((value) => -value), ...out];
});

const MARK_CUT = { cut: [0.127, 0.1, 0.05, 0.26], tail: 1, round: 0.13 };
const FLAT_CUT = { cut: [0.013, 0.013, 0.013, 0.013], tail: 0, round: 0.03 };
const TURNED = multiply(about(X, 35.264), about(Y, -45));
/** The cube at each stop: the logo, the first screen, the six faces, the logo again. */
const STOPS = [
  { pose: TURNED, ...MARK_CUT },
  {
    pose: multiply(about(X, 17), about(Y, -27)),
    cut: [0.055, 0.055, 0.04, 0.2],
    tail: 1,
    round: 0.1,
  },
  ...FRONT.map((pose) => ({ pose, ...FLAT_CUT })),
  { pose: multiply(TURNED, FRONT[5]), ...MARK_CUT },
];
const FIRST_FACE = 2;
const LAST = STOPS.length - 1;

export function startCube() {
  const canvas = document.createElement("canvas");
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: false, depth: false });
  if (!gl) return false;
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return false;
  gl.useProgram(program);
  const uniform = (name) => gl.getUniformLocation(program, name);
  const at = Object.fromEntries(
    "view center reach half_ round_ tail pixel dark inset turn faces open pictures shade lit paper blank"
      .split(" ")
      .map((name) => [name, uniform(name)]),
  );
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const corner = gl.getAttribLocation(program, "corner");
  gl.enableVertexAttribArray(corner);
  gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
  gl.uniformMatrix3fv(at.faces, false, new Float32Array(FACES));
  gl.uniform1iv(at.pictures, [0, 1, 2, 3, 4, 5]);
  const sharp = gl.getExtension("EXT_texture_filter_anisotropic");

  const slots = [...document.querySelectorAll("[data-cube]")];
  const words = slots.map((slot) => slot.parentElement.querySelector(".say"));
  const links = document.querySelector(".top nav");
  const narrow = matchMedia("(max-width: 820px)");
  const images = slots.slice(1, 7).map((slot) => slot.querySelector("picture"));
  const scheme = matchMedia("(prefers-color-scheme: dark)");
  const textures = images.map((_, index) => {
    const texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + index);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    return { on: texture, from: "", shown: 0 };
  });
  const load = async (index) => {
    const texture = textures[index];
    const [...sources] = images[index].querySelectorAll("source");
    const from =
      sources.find((source) => matchMedia(source.media).matches)?.srcset ??
      images[index].querySelector("img").src;
    if (texture.from === from) return;
    texture.from = from;
    const bind = () => {
      gl.activeTexture(gl.TEXTURE0 + index);
      gl.bindTexture(gl.TEXTURE_2D, texture.on);
    };
    try {
      const whole = await createImageBitmap(await (await fetch(from)).blob());
      const { width: across, height: down } = whole;
      bind();
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        across,
        down,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        null, // Filled below, a strip a frame, so a picture that arrives mid-scroll drops none.
      );
      const strip = Math.ceil(down / 6);
      for (let row = 0; row < down; row += strip) {
        await new Promise(requestAnimationFrame);
        if (texture.from !== from) return;
        const rows = Math.min(strip, down - row);
        bind();
        gl.pixelStorei(gl.UNPACK_SKIP_ROWS, row);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, row, across, rows, gl.RGBA, gl.UNSIGNED_BYTE, whole);
        gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
      }
      whole.close();
    } catch {
      texture.from = "";
      return;
    }
    bind();
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (sharp) gl.texParameterf(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, 8);
    texture.ready = true;
    wake();
  };

  // `stop` is where scrolling has got to; `spin` is what a drag adds. Both follow on springs that
  // keep their speed, so scrolling back or catching the cube mid-turn carries on from there.
  const spring = (value, stiffness) => ({ value, speed: 0, to: value, stiffness });
  const stop = spring(scrollY > innerHeight / 2 ? 1 : 0, 26);
  const spin = [spring(0, 90), spring(0, 90)];
  const step = (one, seconds) => {
    const w = Math.sqrt(one.stiffness);
    const gap = one.value - one.to;
    const pull = one.speed + w * gap;
    const fade = Math.exp(-w * seconds);
    one.value = one.to + (gap + pull * seconds) * fade;
    one.speed = (one.speed - w * pull * seconds) * fade;
    if (Math.abs(one.value - one.to) > 1e-4 || Math.abs(one.speed) > 1e-3) return true;
    one.value = one.to;
    one.speed = 0;
    return false;
  };

  let width = 0;
  let height = 0;
  let ratio = 1;
  const measure = () => {
    ratio = Math.min(2, devicePixelRatio);
    width = document.documentElement.clientWidth;
    height = canvas.clientHeight || innerHeight;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    gl.viewport(0, 0, canvas.width, canvas.height);
    const dark = scheme.matches;
    gl.uniform1f(at.dark, dark ? 1 : 0);
    gl.uniform3fv(at.shade, dark ? [0.66, 0.66, 0.655] : [0.035, 0.035, 0.037]);
    gl.uniform3fv(at.paper, dark ? [0.0667, 0.0667, 0.0667] : [0.9569, 0.9569, 0.9529]);
    gl.uniform3fv(at.lit, dark ? [0.97, 0.97, 0.965] : [0.2, 0.2, 0.205]);
  };

  /** Where each section's text ends, measured from its own column, which scrolling leaves alone. */
  let outlines = [];
  const outline = (say) => {
    const { top } = say.getBoundingClientRect();
    const range = document.createRange();
    const text = document.createTreeWalker(say, NodeFilter.SHOW_TEXT);
    const lines = [...say.querySelectorAll("button, .line")].map((box) =>
      box.getBoundingClientRect(),
    );
    while (text.nextNode()) {
      if (text.currentNode.parentElement.closest(".unseen, button, .line")) continue;
      range.selectNodeContents(text.currentNode);
      lines.push(...[...range.getClientRects()].filter((line) => line.width > 1));
    }
    return {
      right: Math.max(...lines.map((line) => line.right)),
      top: Math.min(...lines.map((line) => line.top)) - top,
      bottom: Math.max(...lines.map((line) => line.bottom)) - top,
    };
  };

  /** The two slots either side of the reading position, and how far it is between them. */
  const place = () => {
    const boxes = slots.map((slot) => {
      const box = slot.getBoundingClientRect();
      return { x: box.left + box.width / 2, y: box.top + box.height / 2, size: box.width };
    });
    const rest = boxes.map((box, index) => box.y - Number(slots[index].dataset.rest ?? 0));
    let index = 0;
    while (index < boxes.length - 2 && rest[index + 1] <= 1) index++;
    const t = clamp(-rest[index] / Math.max(1, rest[index + 1] - rest[index]));
    return { from: boxes[index], to: boxes[index + 1], index, t };
  };
  /** Where each slot's middle sits on screen while it is being read. */
  const settle = () => {
    for (const slot of slots) {
      const top = Number.parseFloat(getComputedStyle(slot).top);
      slot.dataset.rest =
        getComputedStyle(slot).position === "sticky" && Number.isFinite(top)
          ? top + slot.offsetHeight / 2
          : slot === slots[0]
            ? slot.getBoundingClientRect().top + scrollY + slot.offsetHeight / 2
            : slots.at(-2).dataset.rest;
    }
  };

  const draw = (seconds) => {
    const { from, to, index, t } = place();
    const between = clamp((t - 0.1) / 0.8);
    // Until its picture is here the cube stays the logo it starts as.
    stop.to = stop.value < 1 && !textures[0].ready ? 0 : index + 1 + ease(between);
    // The logo opens slowly once; after that the cube keeps up with the page.
    if (stop.value > 0.995) stop.stiffness = 170;
    const value = Math.min(LAST, Math.max(0, stop.value));
    const low = Math.min(LAST - 1, Math.floor(value));
    const f = value - low;
    const [a, b] = [STOPS[low], STOPS[low + 1]];
    const turning = low >= FIRST_FACE && low + 1 < LAST ? Math.sin(Math.PI * f) : 0;
    // Between two faces the cube leans, so its top or side shows and it reads as a solid.
    const lean = multiply(about(X, 20 * turning), about(Y, (low % 2 ? 24 : 0) * turning));
    const dragged = multiply(about(X, spin[1].value), about(Y, spin[0].value));
    const pose = multiply(dragged, multiply(lean, slerp(a.pose, b.pose, f)));
    const m = rows(pose);
    const wild = clamp((Math.abs(spin[0].value) + Math.abs(spin[1].value)) / 40);
    const round = mix(a.round, b.round, f) + 0.05 * turning;
    // How far the outline reaches from its middle on each axis, in cube widths.
    const [wide, tall] = m.map(
      (row) => (0.5 - round) * row.reduce((sum, part) => sum + Math.abs(part), 0) + round,
    );
    let size = mix(from.size, to.size, ease(t)) * (1 - 0.24 * Math.max(turning, wild * 0.9));
    let x = mix(from.x, to.x, ease(t));
    let y = mix(from.y, to.y, t);
    // On a phone it stays at the top of the screen while the sections pass under it.
    if (narrow.matches && index > 0 && t < 1) y = Number(slots[index].dataset.rest);

    const text = words.map((say, which) => {
      const { top } = say.getBoundingClientRect();
      return { top: top + outlines[which].top, bottom: top + outlines[which].bottom };
    });
    if (!narrow.matches) {
      // The words own the left of the page: 1 before any of a section's text shows, 0 once it is
      // well away. The cube keeps right of them, whatever its pose, size or speed.
      const near = text.map(({ top, bottom }, which) => {
        const off = Math.max(top - height, -bottom) / height;
        const slow = which < 2 || which === text.length - 1;
        return 1 - ease(clamp((off - 0.05) / (slow ? 0.5 : 0.4)));
      });
      const gap = width * 0.02;
      const free = index === 0 ? (1 - near[0]) * (1 - near[1]) : 0;
      size = mix(size, Math.min(width * 0.9, height * 1.12), free);
      x = mix(x, width / 2, free);
      y = mix(y, height / 2, free);
      // A high power mean: never less than the widest text on screen, without a corner between two.
      const left =
        near.reduce((sum, now, which) => sum + (now * (outlines[which].right + gap)) ** 14, 0) **
        (1 / 14);
      const right = width - gap * 0.6;
      size = lesser(size, (right - left) / (2 * wide), width * 0.08);
      // The links over the first screen stay clear too.
      size = lesser(size, (y - links.getBoundingClientRect().bottom) / tall, 30);
      const least = left + wide * size;
      x = -lesser(-x, -least, width * 0.04);
      x = Math.max(least, lesser(x, right - wide * size, width * 0.04));
    } else if (index === 0) {
      // On a phone it stays small enough to stand under the first words and over the last.
      size = lesser(size, Math.max(0, y - text[0].bottom - 26) / tall, 20);
    } else if (index === words.length - 2) {
      size = lesser(size, Math.max(0, text[index + 1].top - y - 26) / tall, height * 0.16);
    }
    // On a phone the words go out line by line before they would touch the cube.
    for (const [which, { top, bottom }] of text.entries()) {
      const { style } = words[which];
      const under = y + tall * size;
      const passes = which > 0 && which < text.length - 1;
      const apart = Math.max(top - under, y - tall * size - bottom);
      style.opacity = narrow.matches && !passes ? clamp((apart - 4) / 18).toFixed(2) : "";
      const cut = Math.round(under + 4 - top + outlines[which].top);
      style.maskImage =
        narrow.matches && passes && top - under < 26
          ? `linear-gradient(transparent ${cut}px, #000 ${cut + 22}px)`
          : "";
    }
    const half = size / 2;
    const reach = half * 1.75;

    for (const [face, texture] of textures.entries()) {
      const away = Math.abs(value - (face + FIRST_FACE));
      const resting = (face === 0 && value < FIRST_FACE) || (face === 5 && value > LAST - 1);
      const wanted = resting ? 1 : clamp((1 - away) * 2.2);
      if (texture.ready) texture.shown = Math.min(1, texture.shown + seconds * 7);
      texture.open = wanted * (value < 0.4 ? 1 : texture.shown);
      if (away < 1.6 || (face === 0 && value < 2)) void load(face);
    }
    const fading = textures.some((texture) => texture.ready && texture.shown < 1);

    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    canvas.dataset.stop = value.toFixed(3);
    canvas.dataset.box = [x - wide * size, y - tall * size, x + wide * size, y + tall * size]
      .map(Math.round)
      .join(" ");
    if (y + reach < 0 || y - reach > height) return fading;
    gl.uniform2f(at.view, width, height);
    gl.uniform2f(at.center, x, y);
    gl.uniform1f(at.reach, reach);
    gl.uniform1f(at.half_, half);
    gl.uniform1f(at.round_, round * size);
    gl.uniform1f(at.tail, mix(a.tail, b.tail, f));
    gl.uniform1f(
      at.blank,
      value < 1 ? clamp(1 - value * 1.6) : clamp((value - LAST + 1) * 1.8 - 0.8),
    );
    gl.uniform1f(at.pixel, 1 / ratio);
    gl.uniform4fv(
      at.inset,
      a.cut.map((side, i) => mix(side, b.cut[i], f) + 0.03 * turning),
    );
    gl.uniformMatrix3fv(at.turn, false, new Float32Array([...m[0], ...m[1], ...m[2]]));
    gl.uniform1fv(
      at.open,
      textures.map((texture) => texture.open),
    );
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return fading;
  };

  let frame = 0;
  let last = 0;
  const tick = (now) => {
    const seconds = Math.min(0.1, last ? (now - last) / 1000 : 0.016);
    last = now;
    const fading = draw(seconds);
    const moving = [stop, ...spin].map((one) => step(one, seconds)).some(Boolean);
    frame = moving || fading || held ? requestAnimationFrame(tick) : 0;
    if (!frame) last = 0;
  };
  const wake = () => {
    frame ||= requestAnimationFrame(tick);
  };

  // Drag the cube to look round it. A vertical swipe on a phone still scrolls the page.
  let held;
  for (const slot of slots) {
    slot.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      held = { x: event.clientX - spin[0].value * 3, y: event.clientY + spin[1].value * 3 };
      slot.setPointerCapture(event.pointerId);
      for (const one of spin) one.stiffness = 900;
      wake();
    });
    slot.addEventListener("pointermove", (event) => {
      if (!held) return;
      spin[0].to = (event.clientX - held.x) / 3;
      spin[1].to = event.pointerType === "touch" ? 0 : -(held.y - event.clientY) / 3;
      wake();
    });
    const release = () => {
      if (!held) return;
      held = undefined;
      for (const one of spin) Object.assign(one, { to: 0, stiffness: 70 });
      wake();
    };
    slot.addEventListener("pointerup", release);
    slot.addEventListener("pointercancel", release);
    slot.addEventListener("dragstart", (event) => event.preventDefault());
  }

  const resize = () => {
    measure();
    settle();
    outlines = words.map(outline);
    wake();
  };
  canvas.className = "cube";
  canvas.setAttribute("aria-hidden", "true");
  document.body.append(canvas);
  document.documentElement.classList.add("turning");
  resize();
  void document.fonts.ready.then(resize);
  addEventListener("scroll", wake, { passive: true });
  addEventListener(
    "scroll",
    async () => {
      for (const face of images.keys()) await load(face);
    },
    { once: true, passive: true },
  );
  addEventListener("resize", resize);
  scheme.addEventListener("change", () => {
    measure();
    // The pictures follow the scheme on their own; read them again once they have.
    setTimeout(wake, 50);
  });
  canvas.addEventListener("webglcontextlost", () => {
    document.documentElement.classList.replace("turning", "still");
    canvas.remove();
    for (const say of words) say.style.opacity = "";
  });
  requestAnimationFrame(() => document.documentElement.classList.add("ready"));
  return true;
}
