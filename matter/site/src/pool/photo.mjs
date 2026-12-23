// Prepares the page's one photograph: `node matter/site/src/pool/photo.mjs <original.png>`.
// The lanes are bounded by straight ropes, so they can change places without a seam: one swimmer,
// the amber cap, then empty lanes for the app to stand on. Water and ropes are darkened to sit
// behind the words, everything but the cap is made neutral, and one fine grain covers it.

import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";

const here = import.meta.dirname;
const root = NodePath.join(here, "../../../..");
const [pkg] = NodeFS.globSync("node_modules/.pnpm/sharp@*/node_modules/sharp/package.json", {
  cwd: root,
});
const sharp = NodeModule.createRequire(NodePath.join(root, pkg))("sharp");

const WATER = 274;
const ROPES = [274, 347, 415, 485, 554, 621, 688, 755, 822];
const ORDER = [2, 5, "empty", "empty", "empty", "empty", "empty", "empty", "empty"];
/** Lane 4 is empty from this knot in its rope to the right edge; mirrored, that half makes a whole empty lane. */
const EMPTY = 940;
/** Left edge and width in the original, then the widths to write. */
const CROPS = {
  pool: [22, 1820, [1392, 2088, 2784]],
  "pool-phone": [905, 520, [780, 1170]],
};
const CAP = { x: 1168, y: 585, r: 14 };

const [source] = process.argv.slice(2);
const { width } = await sharp(source).metadata();
const strip = (top, height, left = 0) =>
  sharp(source).extract({ left, top, width: width - left, height });
let y = WATER;
const layers = [{ input: await strip(0, WATER).toBuffer(), left: 0, top: 0 }];
const ropes = [];
let cap;
for (const lane of ORDER) {
  const number = lane === "empty" ? 4 : lane;
  const [from, to] = [ROPES[number - 1], ROPES[number]];
  if (lane === "empty") {
    const half = strip(from, to - from, EMPTY);
    layers.push(
      { input: await half.clone().flop().toBuffer(), left: 2 * EMPTY - width, top: y },
      { input: await half.toBuffer(), left: EMPTY, top: y },
    );
  } else layers.push({ input: await strip(from, to - from).toBuffer(), left: 0, top: y });
  if (lane === 5) cap = { ...CAP, y: y + CAP.y - from };
  ropes.push(y + 2);
  y += to - from;
}
const stacked = await sharp({ create: { width, height: y, channels: 3, background: "#101010" } })
  .composite(layers)
  .png()
  .toBuffer();
const sheet = await sharp(stacked).removeAlpha().png().toBuffer();
console.log({ height: y, cap, ropes: ropes.slice(0, 4) });

const GRAIN = 9;
/** Repeatable, so the same picture always gets the same grain. */
const randoms = (state) => () => {
  state = (Math.imul(state ^ (state >>> 15), 1 | state) + 0x6d2b79f5) | 0;
  return ((state ^ (state >>> 14)) >>> 0) / 4294967296;
};
const jobs = Object.entries(CROPS).flatMap(([name, [left, across, widths]]) =>
  widths.map(async (size) => {
    const scale = size / across;
    const { data, info } = await sharp(sheet)
      .extract({ left, top: 0, width: across, height: y })
      .resize({ width: size, kernel: "lanczos3" })
      .sharpen({ sigma: 0.5 + scale * 0.4, m1: 0, m2: 2 })
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const random = randoms(size);
    for (let at = 0; at < data.length; at += 3) {
      const px = ((at / 3) % size) / scale + left;
      const py = Math.floor(at / 3 / size) / scale;
      const [r, g, b] = [data[at], data[at + 1], data[at + 2]];
      const near = Math.hypot(px - cap.x, py - cap.y) < cap.r;
      const amber = near ? Math.min(1, Math.max(0, (r - b - 26) / 40)) : 0;
      let light = 0.3 * r + 0.59 * g + 0.11 * b;
      // Open water keeps its shape at a third of its contrast; a rope is a line, never the subject.
      const rope = ropes.some((at) => Math.abs(py - at) < 3.2);
      if (py < WATER - 3) light = 15 + (light - 15) * 0.34;
      else if (rope && Math.hypot(px - cap.x - 18, py - cap.y + 28) > 7)
        light = 15 + (light - 15) * 0.4;
      const speck = (random() + random() + random() - 1.5) * GRAIN * (1 - amber * 0.6);
      for (let channel = 0; channel < 3; channel++) {
        const value = light * (1 - amber) + data[at + channel] * amber + speck;
        data[at + channel] = value < 0 ? 0 : value > 255 ? 255 : value;
      }
    }
    const out = NodePath.join(here, "art", `${name}-${size}`);
    const drawn = () => sharp(data, { raw: info });
    await drawn().avif({ quality: 54, effort: 6 }).toFile(`${out}.avif`);
    if (name === "pool" && size === widths[0])
      await drawn().webp({ quality: 70 }).toFile(`${out}.webp`);
    console.log(name, size, info.height, NodeFS.statSync(`${out}.avif`).size);
  }),
);
await Promise.all(jobs);
