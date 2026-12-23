// Prepares this page's photographs: `node matter/site/src/sidebyside/art.mjs <folder of originals> [name]`.
// Each one is cropped, made truly neutral except for its amber thing, given levels and one
// film grain at the size it is shown, and written to art/ as AVIF, with one WebP for old browsers.

import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";

const here = import.meta.dirname;
const root = NodePath.join(here, "../../../..");
const [pkg] = NodeFS.globSync("node_modules/.pnpm/sharp@*/node_modules/sharp/package.json", {
  cwd: root,
});
const sharp = NodeModule.createRequire(NodePath.join(root, pkg))("sharp");

const PHOTOS = JSON.parse(NodeFS.readFileSync(NodePath.join(here, "photos.json"), "utf8"));
const clamp = (value) => (value < 0 ? 0 : value > 255 ? 255 : value);

/** A repeatable gaussian, so the same picture always gets the same grain. */
function noise(seed) {
  let state = seed;
  const next = () => {
    state = (Math.imul(state ^ (state >>> 15), 1 | state) + 0x6d2b79f5) | 0;
    return ((state ^ (state >>> 14)) >>> 0) / 4294967296;
  };
  return () => next() + next() + next() - 1.5;
}

const [folder, only] = process.argv.slice(2);
for (const [name, photo] of Object.entries(PHOTOS)) {
  if (only && !name.startsWith(only)) continue;
  const { from, crop, widths, black = 0, white = 255, gamma = 1, grain = 5, quality = 50 } = photo;
  // `amber` is the one patch that may keep its colour, `burn` darkens the top as a printer would.
  const { amber: patch, burn, turn = 0, sharp: crisp = 0 } = photo;
  const source = NodePath.join(folder, from);
  const { width: w, height: h } = await sharp(source).metadata();
  const [x0, y0, x1, y1] = crop ?? [0, 0, 1, 1];
  const box = {
    left: Math.round(x0 * w),
    top: Math.round(y0 * h),
    width: Math.round((x1 - x0) * w),
    height: Math.round((y1 - y0) * h),
  };
  for (const width of widths) {
    const { data, info } = await sharp(await sharp(source).extract(box).rotate(turn).toBuffer())
      .resize({ width, kernel: "lanczos3" })
      .sharpen({ sigma: 0.5 + width / 2400, m1: 0, m2: crisp * 2, y2: 5, y3: 8 })
      .removeAlpha()
      .toColourspace("srgb")
      .raw()
      .toBuffer({ resolveWithObject: true });
    const roll = noise(width);
    for (let at = 0; at < data.length; at += 3) {
      const x = ((at / 3) % info.width) / info.width;
      const y = Math.floor(at / 3 / info.width) / info.height;
      const [r, g, b] = [data[at], data[at + 1], data[at + 2]];
      const light = 0.3 * r + 0.59 * g + 0.11 * b;
      // Amber keeps its colour; any other tint in the original goes.
      const inside = x > patch[0] && y > patch[1] && x < patch[2] && y < patch[3];
      const amber = inside && r > b && r >= g ? Math.min(1, Math.max(0, (r - b - 26) / 40)) : 0;
      const level = (value) => 255 * Math.max(0, (value - black) / (white - black)) ** gamma;
      const fade = burn ? Math.min(1, Math.max(0, (y - burn[0]) / (burn[1] - burn[0]))) : 1;
      const toned =
        level(light) * (burn ? burn[2] + (1 - burn[2]) * fade * fade * (3 - 2 * fade) : 1);
      const speck = roll() * grain * (0.55 + 0.45 * Math.sin((Math.PI * light) / 255));
      for (let channel = 0; channel < 3; channel++)
        data[at + channel] = clamp(
          toned * (1 - amber) + data[at + channel] * amber + speck * (1 - amber * 0.6),
        );
    }
    const drawn = () => sharp(data, { raw: info });
    await drawn()
      .avif({ quality, effort: 5, chromaSubsampling: "4:4:4" })
      .toFile(NodePath.join(here, `art/${name}-${width}.avif`));
    if (width === Math.min(...widths.filter((size) => size >= 1000), Math.max(...widths)))
      await drawn()
        .webp({ quality: 72 })
        .toFile(NodePath.join(here, `art/${name}.webp`));
    console.log(name, width, info.height);
  }
}
