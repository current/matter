// Photographs the built page for its own use: the still cube people see with reduced motion, the
// picture shared links show, and the Home Screen icon. `node matter/site/portrait.mjs`, after
// shoot.mjs or a change to the first screen.

import * as NodeChildProcess from "node:child_process";
import * as NodeEvents from "node:events";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

const here = import.meta.dirname;
const root = NodePath.dirname(NodePath.dirname(here));
const load = NodeModule.createRequire(NodePath.join(root, "scripts/package.json"));
const { chromium } = load("playwright-core");
const [sharpEntry] = NodeFS.globSync("node_modules/.pnpm/sharp@*/node_modules/sharp", {
  cwd: root,
});
const sharp = load(NodePath.join(root, sharpEntry));
const cache = NodePath.join(NodeOS.homedir(), ".cache/ms-playwright");
const [executable] = NodeFS.globSync("chromium-*/chrome-linux*/chrome", { cwd: cache })
  .toSorted()
  .toReversed();

const PORT = "4179";
const server = NodeChildProcess.spawn(
  process.execPath,
  [NodePath.join(here, "build.mjs"), "--serve"],
  { env: { ...process.env, PORT }, stdio: ["ignore", "pipe", "inherit"] },
);
const browser = await chromium.launch({
  executablePath: NodePath.join(cache, executable),
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
try {
  let said = "";
  while (!said.includes("http://")) said += (await NodeEvents.once(server.stdout, "data"))[0];
  /** The first screen once the cube has opened, without the links around it. */
  const first = async (colorScheme, width, height, deviceScaleFactor) => {
    const page = await browser.newPage({
      viewport: { width, height },
      colorScheme,
      deviceScaleFactor,
    });
    await page.goto(`http://127.0.0.1:${PORT}/drafts/a`);
    await page.waitForFunction(() => document.querySelector(".cube")?.dataset.stop === "1.000");
    await page.waitForTimeout(500);
    return page;
  };
  for (const scheme of ["light", "dark"]) {
    const page = await first(scheme, 1600, 1100, 1.5);
    const clip = await page.evaluate(() => {
      for (const part of document.querySelectorAll(".top, .first .say")) part.style.opacity = 0;
      // See-through, so the picture has no edge of its own on the page.
      document.documentElement.style.background = "transparent";
      const box = document.querySelector(".first .slot").getBoundingClientRect();
      const side = box.width * 1.75;
      return {
        x: box.x + box.width / 2 - side / 2,
        y: box.y + box.height / 2 - side / 2,
        width: side,
        height: side,
      };
    });
    await sharp(await page.screenshot({ clip, omitBackground: true }))
      .resize({ width: 1200 })
      .webp({ quality: 84 })
      .toFile(NodePath.join(here, `images/cube-${scheme}.webp`));
    await page.close();
  }
  const page = await first("light", 1200, 630, 1);
  await page.evaluate(() => {
    for (const part of document.querySelectorAll(".top nav, .first .note")) part.style.opacity = 0;
  });
  await page.waitForTimeout(200);
  await sharp(await page.screenshot())
    .png({ palette: true, quality: 90 })
    .toFile(NodePath.join(here, "public/share.png"));
  await sharp(NodePath.join(root, "assets/matter/dark-192.png"))
    .resize(180)
    .png({ palette: true })
    .toFile(NodePath.join(here, "public/apple-touch-icon.png"));
} finally {
  await browser.close();
  server.kill();
}
