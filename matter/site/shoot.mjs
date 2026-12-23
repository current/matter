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

const WIDE = 1040;
const NARROW = 440;
/** name, scene, window size, step */
const SHOTS = [
  ["needs-you", "site-question", WIDE],
  ["agents", "site-agents", WIDE, "agents"],
  ["bot", "site-bot", WIDE],
  ["design", "site-design", 1240, "design"],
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
    if (wanted(name) && !name.startsWith("phone"))
      await save(read(`${name}-${theme}`), `${name}-${theme}`, width === NARROW ? 880 : 1560);

  // The notch hangs from the top edge of an empty screen.
  if (wanted("notch"))
    for (const [name, size, scale] of [
      ["notch", 1560, 1.2],
      ["notch-narrow", 880, 1.2],
    ]) {
      const notch = await read("notch-list")
        .resize({ width: Math.round(size * scale) })
        .toBuffer({ resolveWithObject: true });
      const wide = Math.min(size, notch.info.width);
      const crop = {
        left: Math.round((notch.info.width - wide) / 2),
        top: 0,
        width: wide,
        height: Math.min(size, notch.info.height),
      };
      const screen = await sharp({
        create: { width: size, height: size, channels: 3, background: GROUND[theme] },
      })
        .composite([
          {
            input: await sharp(notch.data).extract(crop).toBuffer(),
            left: Math.round((size - wide) / 2),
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
