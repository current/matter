// Cuts the malachite on the page: `node matter/site/src/malachite/stone.mjs [name…]`.
// Real malachite grows in shells around many centres. Here every point takes the distance to its
// nearest centre through warped space, that distance picks a band, and the direction it grew in
// catches the light the way the mineral's fibres do.

import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";

const root = NodePath.resolve(import.meta.dirname, "../../../..");
const sharp = NodeModule.createRequire(
  NodeFS.globSync(
    NodePath.join(root, "node_modules/.pnpm/sharp@*/node_modules/sharp/package.json"),
  )[0],
)("sharp");

/** name: width, height, points across the short side, seed, light (0 dark, 1 bright), quality */
const SLABS = {
  frame: { width: 2560, height: 1720, across: 3.1, seed: 11, light: 0.5, quality: 62 },
  band: { width: 2880, height: 1360, across: 2.3, seed: 29, light: 0.44, quality: 60 },
  last: { width: 2880, height: 1500, across: 1.7, seed: 47, light: 0.5, quality: 62 },
  edge: { width: 900, height: 1500, across: 1.8, seed: 5, light: 0.52, quality: 60 },
};

const smooth = (t) => t * t * (3 - 2 * t);
const mix = (a, b, t) => a + (b - a) * t;
const clamp = (x, low = 0, high = 1) => (x < low ? low : x > high ? high : x);
const step = (a, b, x) => smooth(clamp((x - a) / (b - a)));

function hash(x, y, seed) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function noise(x, y, seed) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const u = smooth(x - xi);
  const v = smooth(y - yi);
  return mix(
    mix(hash(xi, yi, seed), hash(xi + 1, yi, seed), u),
    mix(hash(xi, yi + 1, seed), hash(xi + 1, yi + 1, seed), u),
    v,
  );
}
function layers(x, y, seed, count) {
  let sum = 0;
  let size = 0.5;
  for (let i = 0; i < count; i += 1) {
    sum += (noise(x, y, seed + i * 17) - 0.5) * size;
    x = x * 2.03 + 7.1;
    y = y * 2.03 + 3.7;
    size /= 2;
  }
  return sum;
}

// Near-black to the bright mineral green, in the order the bands use them.
const GREENS = [
  [0, [3, 16, 12]],
  [0.16, [5, 34, 26]],
  [0.34, [8, 62, 47]],
  [0.52, [14, 96, 72]],
  [0.68, [28, 134, 101]],
  [0.83, [72, 172, 136]],
  [1, [150, 214, 184]],
];
function green(t, out) {
  t = clamp(t);
  let i = 1;
  while (i < GREENS.length - 1 && GREENS[i][0] < t) i += 1;
  const [from, a] = GREENS[i - 1];
  const [to, b] = GREENS[i];
  const k = (t - from) / (to - from);
  for (let c = 0; c < 3; c += 1) out[c] = mix(a[c], b[c], k);
}

function cut({ width, height, across, seed, light }) {
  const pixels = Buffer.alloc(width * height * 3);
  const unit = across / height;
  const aspect = width / height;
  // Centres on a jittered grid, each with its own start and speed, so shells of different sizes
  // press into one another.
  const centres = [];
  const cell = 0.92;
  for (let gy = -2; gy < across / cell + 2; gy += 1)
    for (let gx = -2; gx < (across * aspect) / cell + 2; gx += 1) {
      const r = hash(gx, gy, seed + 3);
      if (r < 0.34) continue;
      centres.push({
        x: (gx + hash(gx, gy, seed)) * cell,
        y: (gy + hash(gx, gy, seed + 1)) * cell,
        born: hash(gx, gy, seed + 2) ** 2 * 0.85,
        pace: 0.82 + hash(gx, gy, seed + 4) * 0.5,
      });
    }

  const field = (px, py) => {
    const wx = layers(px * 0.85, py * 0.85, seed + 100, 4) * 0.95;
    const wy = layers(px * 0.85, py * 0.85, seed + 200, 4) * 0.95;
    const x = px + wx;
    const y = py + wy;
    let best = 1e9;
    let second = 1e9;
    let near = 0;
    for (let i = 0; i < centres.length; i += 1) {
      const c = centres[i];
      const dx = x - c.x;
      const dy = y - c.y;
      const d = Math.sqrt(dx * dx + dy * dy) * c.pace - c.born;
      if (d < best) {
        second = best;
        best = d;
        near = i;
      } else if (d < second) second = d;
    }
    // Where two shells meet, the growth rounds off a little.
    const k = 0.045;
    const h = clamp(0.5 + (0.5 * (second - best)) / k);
    const d = mix(second, best, h) - k * h * (1 - h);
    return { d, near, seam: second - best, x, y };
  };

  const colour = [0, 0, 0];
  const e = unit * 1.5;
  for (let j = 0; j < height; j += 1)
    for (let i = 0; i < width; i += 1) {
      const px = i * unit;
      const py = j * unit;
      const here = field(px, py);
      const gx = field(px + e, py).d - here.d;
      const gy = field(px, py + e).d - here.d;
      const length = Math.hypot(gx, gy) || 1e-9;
      const nx = gx / length;
      const ny = gy / length;
      // Bands breathe along their length.
      const d = here.d + layers(px * 2.6, py * 2.6, seed + 300, 3) * 0.05 + 10;

      // Broad zones, then bands, then hairlines, each only a function of the distance grown.
      const zone = noise(d * 2.1, 0.5, seed + 400);
      const wide = noise(d * 9, 1.5, seed + 401);
      const narrow = noise(d * 27, 2.5, seed + 402);
      const fine = noise(d * 78, 3.5, seed + 403);
      let tone =
        0.08 + zone * 0.42 + (wide - 0.5) * 0.5 + (narrow - 0.5) * 0.3 + (fine - 0.5) * 0.13;
      // Some bands end in a sharp edge.
      const cutAt = d * 6.5;
      const edge = cutAt - Math.floor(cutAt);
      const strength = hash(Math.floor(cutAt), 9, seed + 404);
      tone += strength > 0.45 ? (1 - step(0, 0.55, edge)) * (strength - 0.35) * 0.55 : 0;
      // Hairlines, dark and pale.
      const at = d * 34;
      const lineAt = Math.abs(at - Math.floor(at) - 0.5);
      const which = hash(Math.floor(at), 4, seed + 405);
      const thin = 1 - step(0.02, 0.17, lineAt);
      if (which > 0.72) tone -= thin * 0.3;
      else if (which < 0.16) tone += thin * 0.22;
      // Shells darken into the seam between them.
      tone -= (1 - step(0, 0.05, here.seam)) * 0.16;

      // Fibres stand across the bands.
      const c = centres[here.near];
      const angle = Math.atan2(here.y - c.y, here.x - c.x);
      const reach = Math.max(0.15, Math.hypot(here.x - c.x, here.y - c.y));
      const ray = noise(angle * reach * 95 + here.near * 31, d * 7, seed + 500) - 0.5;
      const ray2 = noise(angle * reach * 240 + here.near * 57, d * 16, seed + 501) - 0.5;
      tone += (ray * 0.055 + ray2 * 0.045) * (0.4 + zone);

      // The silk: fibres turned to the lamp are brighter.
      const facing = nx * -0.55 + ny * -0.83;
      const silk = facing * 0.13 + (facing > 0 ? facing ** 3 * 0.1 : 0);
      tone = (tone - 0.42) * 1.12 + 0.42 + silk + (light - 0.5) * 0.4;
      green(tone, colour);

      // A few healed cracks, and pits the polish missed.
      const vein = Math.abs(layers(px * 0.9 + 40, py * 0.9 + 9, seed + 600, 5));
      const crack =
        (1 - step(0, 0.0032, vein)) * step(0.45, 0.62, noise(px * 1.3, py * 1.3, seed + 610));
      const pit = noise(i * 0.35, j * 0.35, seed + 620) > 0.965 ? 0.12 : 0;

      // One soft lamp from the top left, and its reflection on the polish.
      const u = i / width;
      const v = j / height;
      const lamp = 1.12 - 0.42 * smooth(clamp(Math.hypot(u - 0.24, (v - 0.12) * 0.9) / 1.05));
      const sheen = Math.exp(-(((u * 0.8 + v * 0.62 - 0.36) / 0.11) ** 2)) * 0.05;
      const grain = (hash(i, j, seed + 700) - 0.5) * 7;
      const at3 = (j * width + i) * 3;
      for (let k = 0; k < 3; k += 1) {
        let value = colour[k] * lamp * (1 - crack * 0.55 - pit);
        value += (255 - value) * sheen * (k === 1 ? 1 : 0.88);
        pixels[at3 + k] = clamp(value + grain, 0, 255);
      }
    }
  return { pixels, width, height };
}

const wanted = process.argv.slice(2).filter((name) => name in SLABS);
const scale = Number(process.env.STONE_SCALE ?? 1);
const out = process.env.STONE_OUT ?? NodePath.join(import.meta.dirname, "images");
NodeFS.mkdirSync(out, { recursive: true });
for (const name of wanted.length > 0 ? wanted : Object.keys(SLABS)) {
  const slab = { ...SLABS[name] };
  slab.width = Math.round(slab.width * scale);
  slab.height = Math.round(slab.height * scale);
  const { pixels, width, height } = cut(slab);
  const picture = sharp(pixels, { raw: { width, height, channels: 3 } });
  const file = NodePath.join(out, `stone-${name}.webp`);
  await picture.webp({ quality: slab.quality, smartSubsample: true }).toFile(file);
  console.log(name, width, height, `${Math.round(NodeFS.statSync(file).size / 1024)} KB`);
}
