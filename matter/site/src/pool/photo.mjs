// Prepares the page's one photograph: `node matter/site/src/pool/photo.mjs <original.png>`.
// The lanes are bounded by straight ropes, so they can change places without a seam: the amber cap
// moves up to the third lane, clear of the app. Then neutral greys, levels and one film grain.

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
/** Below the cap the app covers the middle, so the rest is one lane that is empty at the sides. */
const ORDER = [1, 2, 5, 4, 4, 4, 4, 4];
/** Left edge and width in the original, then the widths to write. */
const CROPS = {
  pool: [150, 1547, [1392, 2088, 2784]],
  "pool-phone": [905, 520, [780, 1170]],
};
const CAP = { x: 1168, y: 585, r: 14 };

const [source] = process.argv.slice(2);
const { width } = await sharp(source).metadata();
const strip = (top, height) => sharp(source).extract({ left: 0, top, width, height }).toBuffer();
let y = WATER;
const layers = [{ input: await strip(0, WATER), left: 0, top: 0 }];
let cap;
for (const lane of ORDER) {
  const [from, to] = [ROPES[lane - 1], ROPES[lane]];
  layers.push({ input: await strip(from, to - from), left: 0, top: y });
  if (CAP.y > from && CAP.y < to) cap = { ...CAP, y: y + CAP.y - from };
  y += to - from;
}
const stacked = await sharp({ create: { width, height: y, channels: 3, background: "#101010" } })
  .composite(layers)
  .png()
  .toBuffer();
const sheet = await sharp(stacked).removeAlpha().png().toBuffer();
console.log({ height: y, cap });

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
      .sharpen({ sigma: 0.5 + scale * 0.4, m1: 0, m2: 1.2 })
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
      const light = 0.3 * r + 0.59 * g + 0.11 * b;
      const speck = (random() + random() + random() - 1.5) * 7 * (1 - amber * 0.6);
      for (let channel = 0; channel < 3; channel++) {
        const value = light * (1 - amber) + data[at + channel] * amber + speck;
        data[at + channel] = value < 0 ? 0 : value > 255 ? 255 : value;
      }
    }
    const out = NodePath.join(here, "art", `${name}-${size}`);
    const drawn = () => sharp(data, { raw: info });
    await drawn().avif({ quality: 50, effort: 6 }).toFile(`${out}.avif`);
    if (name === "pool" && size === widths[0])
      await drawn().webp({ quality: 70 }).toFile(`${out}.webp`);
    console.log(name, size, info.height, NodeFS.statSync(`${out}.avif`).size);
  }),
);
await Promise.all(jobs);
