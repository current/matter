// Takes the picture that shared links show from the first screen: `node matter/site/share.mjs`
// after a change to the headline or the photograph. It needs an installed Playwright Chromium.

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
const browser = await chromium.launch({ executablePath: NodePath.join(cache, executable) });
try {
  let said = "";
  while (!said.includes("http://")) said += (await NodeEvents.once(server.stdout, "data"))[0];
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, bypassCSP: true });
  await page.goto(`http://127.0.0.1:${PORT}/`);
  await page.addStyleTag({
    content: `
      .top, .app, .frame .say p, .frame .command { display: none }
      .hero { --wide: 1680px; margin: 0 }
      .frame { width: 1200px; height: 630px; padding: 0; border-radius: 0 }
      .frame img { top: 121px; bottom: auto; width: 1680px; max-width: none }
      .frame .say { width: auto; margin: 0; padding: 64px 72px }
      .frame h1 { max-width: 800px; margin-top: 36px; font-size: 80px; line-height: 82px }
      .brand { gap: 14px; color: #fff; font-size: 30px }
      .brand svg { width: 34px; height: 37px }`,
  });
  await page.evaluate(async () => {
    document.querySelector(".frame .say").prepend(document.querySelector(".top .brand"));
    await document.fonts.ready;
    await document.querySelector(".frame img").decode();
  });
  await sharp(await page.screenshot())
    .png({ palette: true, quality: 70, effort: 10 })
    .toFile(NodePath.join(here, "public/share.png"));
} finally {
  await browser.close();
  server.kill();
}
