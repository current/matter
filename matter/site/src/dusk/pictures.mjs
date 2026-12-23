// Writes images/dusk/: `node matter/site/src/dusk/pictures.mjs <night> <morning> <window>`, two
// photographs and what `node matter/ui-shot.mjs --scene=site-chat --theme=dark --scale=3
// --width=1040 --height=690 --do matter/site/steps/dusk-window.mjs --out=.t3/dusk` wrote.

import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";

const site = NodePath.dirname(NodePath.dirname(import.meta.dirname));
const root = NodePath.dirname(NodePath.dirname(site));
const out = NodePath.join(site, "images/dusk");
const sharp = NodeModule.createRequire(
  NodeFS.globSync(
    NodePath.join(root, "node_modules/.pnpm/sharp@*/node_modules/sharp/package.json"),
  )[0],
)("sharp");
const [night, morning, app] = process.argv.slice(2);
/** The page's ground; the darkest black of a photograph becomes it, so the picture has no edge. */
const GROUND = 0x14;

async function each(input, change) {
  const { data, info } = await sharp(input)
    .removeAlpha()
    .toColourspace("srgb")
    .raw()
    .toBuffer({ resolveWithObject: true });
  for (let i = 0, n = 0; i < data.length; i += 3, n += 1) {
    const next = change(data[i], data[i + 1], data[i + 2], n % info.width, (n / info.width) | 0);
    for (let c = 0; c < 3; c += 1) data[i + c] = Math.max(0, Math.min(255, next[c]));
  }
  return sharp(data, { raw: { width: info.width, height: info.height, channels: 3 } });
}
const smooth = (from, to, x) => {
  const t = Math.max(0, Math.min(1, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

/** Dims a photograph onto the ground, all but the phone's light. */
const dim = (light, amount, shade) => (r, g, b, x, y) => {
  const near = Math.exp(-((x - light[0]) ** 2 + (y - light[1]) ** 2) / (2 * 34 ** 2));
  const by = shade(x, y) * (amount + (1 - amount) * near);
  const black = (value) => Math.max(0, value - 9) * (255 / 246);
  return [r, g, b].map((value) => GROUND + black(value) * by * (1 - GROUND / 255));
};

NodeFS.mkdirSync(out, { recursive: true });
const save = (picture, name, width, quality) =>
  picture
    .clone()
    .resize({ width, withoutEnlargement: true })
    .avif({ quality, effort: 4, chromaSubsampling: "4:4:4" })
    .toFile(NodePath.join(out, `${name}.avif`));

const cut = async (picture, left, width) => {
  const { data, info } = await picture.clone().raw().toBuffer({ resolveWithObject: true });
  return sharp(data, { raw: info }).extract({ left, top: 0, width, height: info.height });
};

/** Everything in the window but amber goes grey, like the photograph behind it. */
const calm = (r, g, b) => {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const amber = r === max && b === min && g > r * 0.62 && (max - min) / (max || 1) > 0.35;
  const grey = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return amber ? [r, g, b] : [grey, grey, grey];
};

await Promise.all([
  (async () => {
    // The chair and the near end of the desk fall into the dark, where the words are.
    // The top is quieter behind the links, and the foot ends in the ground.
    const shade = (x, y) =>
      smooth(560, 1080, x) * (0.5 + 0.5 * smooth(40, 260, y)) * (1 - smooth(730, 846, y));
    const room = await each(night, dim([1547, 703], 0.68, shade));
    const narrow = await cut(room, 860, 1000);
    await Promise.all([
      save(room, "desk-night", 1860, 58),
      save(narrow, "desk-night-narrow", 1000, 55),
    ]);
  })(),
  (async () => {
    // No chair behind the words here either; the light on the wall stays.
    const shade = (x, y) =>
      (0.6 + 0.4 * smooth(500, 1000, x)) * (1 - (1 - smooth(600, 860, x)) * smooth(300, 420, y));
    await save(await each(morning, dim([1547, 703], 0.86, shade)), "desk-morning", 1860, 56);
  })(),
  (async () => {
    const window = await each(app, calm);
    const narrow = await cut(window, 0, 2340);
    await Promise.all([save(window, "window", 2400, 62), save(narrow, "window-narrow", 1560, 58)]);
  })(),
]);
for (const file of NodeFS.readdirSync(out))
  console.log(file, Math.round(NodeFS.statSync(NodePath.join(out, file)).size / 1024), "KB");
