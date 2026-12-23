// Takes every picture on matter.pm again and writes them to images/: `node matter/site/shoot.mjs`.
// Names after it take only those, and --reuse only converts what the last run photographed.
// The app is this checkout's own, on made-up data, through matter/ui-shot.mjs.

import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";

const root = NodePath.dirname(NodePath.dirname(import.meta.dirname));
const raw = NodePath.join(root, ".t3/site-shots");
const images = NodePath.join(import.meta.dirname, "images");
const sharp = NodeModule.createRequire(
  NodeFS.globSync(
    NodePath.join(root, "node_modules/.pnpm/sharp@*/node_modules/sharp/package.json"),
  )[0],
)("sharp");
const run = (...args) =>
  NodeChildProcess.execFileSync(process.execPath, args, { cwd: root, stdio: "inherit" });

const WIDE = 780;
const NARROW = 440;
/** The middle of the design window's canvas, in points. */
const CANVAS = 886;
/** name, scene, window width, step, window height */
const SHOTS = [
  ["needs-you", "site-question", WIDE],
  ["agents", "site-agents", WIDE, "agents"],
  ["bot", "site-bot", WIDE],
  ["design", "site-design", 1640, "design", 940],
  ["needs-you-narrow", "site-question", NARROW],
  ["agents-narrow", "site-agents", NARROW, "agents"],
  ["bot-narrow", "site-bot", NARROW],
  ["phone-question", "site-question", 390, undefined, 844],
  ["phone-approval", "site-approval", 390, undefined, 844],
];
const THEMES = ["light", "dark"];
const GROUND = { light: "#e2e2e0", dark: "#2b2b2a" };

const reuse = process.argv.includes("--reuse");
const only = process.argv.slice(2).filter((name) => name !== "--reuse");
const wanted = (name) =>
  only.length === 0 || only.includes(name.split("-narrow")[0]) || only.includes(name);

for (const [name, scene, width, step, height = width] of SHOTS) {
  if (reuse || !wanted(name)) continue;
  const out = NodePath.join(raw, name);
  run(
    "matter/ui-shot.mjs",
    `--scene=${scene}`,
    "--scale=2",
    `--out=${out}`,
    `--width=${width}`,
    `--height=${height}`,
    ...(step ? ["--do", NodePath.join(import.meta.dirname, "steps", `${step}.mjs`)] : []),
  );
  for (const theme of THEMES)
    NodeFS.renameSync(
      NodePath.join(out, `${scene}-${theme}.png`),
      NodePath.join(raw, `${name}-${theme}.png`),
    );
}
if (!reuse && wanted("notch")) run("matter/site/notch.mjs", raw);

const read = (name) => sharp(NodePath.join(raw, `${name}.png`));
const save = (picture, name, width) =>
  picture
    .resize({ width })
    .webp({ quality: 84, smartSubsample: true })
    .toFile(NodePath.join(images, `${name}.webp`));
NodeFS.mkdirSync(images, { recursive: true });

for (const theme of THEMES) {
  for (const [name, , width] of SHOTS)
    if (wanted(name) && !name.startsWith("phone") && name !== "design")
      await save(read(`${name}-${theme}`), `${name}-${theme}`, width === NARROW ? 880 : 1560);

  // The canvas with its three screens, without the panels beside it.
  if (wanted("design"))
    await save(
      read(`design-${theme}`).extract({
        left: (CANVAS - 430) * 2,
        top: 42 * 2,
        width: 860 * 2,
        height: 860 * 2,
      }),
      `design-${theme}`,
      1560,
    );

  // The notch, open at the top of a screen that has the design window on it: the menu bar's empty
  // middle, then the window. Sizes are in points.
  if (wanted("notch"))
    for (const [name, size, wide] of [
      ["notch", 1560, 600],
      ["notch-narrow", 880, 470],
    ]) {
      const scale = size / wide;
      const px = (points) => Math.round(points * scale);
      const windowPart = await read(`design-${theme}`)
        .extract({
          left: Math.round((CANVAS - wide / 2) * 2),
          top: 0,
          width: wide * 2,
          height: Math.round((wide - 32) * 2),
        })
        .resize({ width: size, height: size - px(32), fit: "fill" })
        .toBuffer();
      const notch = sharp(
        await read("notch-list")
          .resize({ width: px(520) })
          .png()
          .toBuffer(),
      );
      const { width, height } = await notch.metadata();
      const shown = Math.min(size, width);
      const screen = await sharp({
        create: { width: size, height: size, channels: 3, background: GROUND[theme] },
      })
        .composite([
          { input: windowPart, left: 0, top: px(32) },
          {
            input: await notch
              .extract({
                left: Math.round((width - shown) / 2),
                top: 0,
                width: shown,
                height: Math.min(size, height),
              })
              .toBuffer(),
            left: Math.round((size - shown) / 2),
            top: 0,
          },
        ])
        .png()
        .toBuffer();
      await save(sharp(screen), `${name}-${theme}`, size);
    }

  // Two phone windows side by side.
  if (wanted("phone-question") || wanted("phone-approval")) {
    const size = 1560;
    const width = 660;
    const height = Math.round((width * 844) / 390);
    const mask = Buffer.from(
      `<svg width="${width}" height="${height}"><rect width="${width}" height="${height}" rx="80"/></svg>`,
    );
    const phones = await Promise.all(
      ["phone-question", "phone-approval"].map((name) =>
        read(`${name}-${theme}`)
          .resize({ width, height })
          .composite([{ input: mask, blend: "dest-in" }])
          .png()
          .toBuffer(),
      ),
    );
    const both = await sharp({
      create: { width: size, height: size, channels: 3, background: GROUND[theme] },
    })
      .composite(
        phones.map((input, index) => ({
          input,
          left: 85 + index * (width + 70),
          top: Math.round((size - height) / 2),
        })),
      )
      .png()
      .toBuffer();
    await save(sharp(both), `phone-${theme}`, size);
    await save(sharp(both), `phone-narrow-${theme}`, 880);
  }
}
