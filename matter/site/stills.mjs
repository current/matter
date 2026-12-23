// Prints the copies of the "print" page's pictures that readers without scripts or WebGL get:
// `node matter/site/stills.mjs`, after a change to a picture or to src/print/press.js.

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

const PORT = "4178";
const server = NodeChildProcess.spawn(
  process.execPath,
  [NodePath.join(here, "build.mjs"), "--serve"],
  { env: { ...process.env, PORT }, stdio: ["ignore", "pipe", "inherit"] },
);
const browser = await chromium.launch({
  executablePath: NodePath.join(cache, executable),
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
const PLATES = {
  lanes: ".pool",
  birds: ".wire",
  rowers: ".crew",
  field: ".furrows",
  night: ".night",
  agents: ".proof",
  cranes: ".end",
};
const REVERSED = new Set(["rowers", "night"]);
try {
  let said = "";
  while (!said.includes("http://")) said += (await NodeEvents.once(server.stdout, "data"))[0];
  await Promise.all(
    Object.entries(PLATES).map(async ([name, place]) => {
      const page = await browser.newPage({
        viewport: { width: 1440, height: 900 },
        bypassCSP: true,
      });
      await page.goto(`http://127.0.0.1:${PORT}/drafts/print`);
      const paper = REVERSED.has(name) ? "#0a0a0a" : "#fff";
      await page.addStyleTag({
        content: `html, body { background: ${paper} !important }
          body * { visibility: hidden !important; transition: none !important }
          ${place} canvas.print { visibility: visible !important }`,
      });
      const canvas = page.locator(`${place} canvas.print`);
      await canvas.scrollIntoViewIfNeeded();
      // Loading, then the second a print takes to come up.
      await page.waitForTimeout(5_000);
      await sharp(await canvas.screenshot())
        .webp({ quality: 45, effort: 6 })
        .toFile(NodePath.join(here, `images/print/${name}-still.webp`));
    }),
  );
} finally {
  await browser.close();
  server.kill();
}
