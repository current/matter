// Takes the first screen's picture of the app: `node matter/site/src/pool/app.mjs <lifted.json>`.
// The file holds Matter's own rendered window, as lifted from the `site-*` scenes by the `window`
// page. This keeps one chat and a short sidebar, and leaves colour only on what needs you.

import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

const here = import.meta.dirname;
const root = NodePath.join(here, "../../../..");
const need = (glob) => {
  const [pkg] = NodeFS.globSync(`node_modules/.pnpm/${glob}/package.json`, {
    cwd: root,
  }).toReversed();
  return NodeModule.createRequire(NodePath.join(root, pkg));
};
const sharp = need("sharp@*/node_modules/sharp")("sharp");
const { chromium } = need("playwright-core@*/node_modules/playwright-core")("playwright-core");
const [chrome] = NodeFS.globSync(
  NodePath.join(NodeOS.homedir(), ".cache/ms-playwright/chromium-*/chrome-linux64/chrome"),
).toReversed();
const [geist] = NodeFS.globSync(
  "node_modules/.pnpm/@fontsource-variable+geist@*/node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2",
  { cwd: root },
);

const { pieces, css } = JSON.parse(NodeFS.readFileSync(process.argv[2], "utf8"));
const font = NodeFS.readFileSync(NodePath.join(root, geist)).toString("base64");
const [width, height, scale] = [1200, 760, 3];
const browser = await chromium.launch({ executablePath: chrome });
const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale });
await page.setContent(`<!doctype html><meta charset="utf-8"><style>${css}</style><style>
  @font-face{font-family:Geist;src:url(data:font/woff2;base64,${font}) format("woff2");font-weight:100 900}
  *,*::before,*::after{box-sizing:border-box;border:0 solid;margin:0;padding:0}
  .app svg *{vector-effect:none}
  .app{width:${width}px;height:${height}px;overflow:hidden;font-family:Geist;font-size:16px;line-height:24px}
  [data-card]::before{height:100%!important}
  [data-first]{margin-bottom:0!important}
  [data-first]::after{display:none!important}
</style><div class="app">${pieces.agents}</div>`);
const amber = await page.evaluate(() => {
  const all = [...document.querySelectorAll(".app *")];
  const word = (text) => all.filter((el) => !el.children.length && el.textContent.trim() === text);
  const box = (el) => el.getBoundingClientRect();
  const up = (el, test) => (test(el) ? el : up(el.parentElement, test));
  /** Removes a piece and lets what held it shrink: the lift wrote every height out in pixels. */
  const drop = (el) => {
    for (
      let at = el.parentElement;
      at && box(at).height < 700 && box(at).width < 300;
      at = at.parentElement
    )
      if (getComputedStyle(at).display !== "grid") at.style.height = "auto";
    el.remove();
  };
  for (const name of ["Tasks", "Design", "Issues", "Pull requests", "Automations"])
    drop(word(name)[0].parentElement);
  drop(up(word("Bots")[0], (el) => box(el).height >= 80));
  drop(up(word("All activity")[0], (el) => box(el).width > 200));
  drop(
    up(
      document.querySelector('[data-row="Deploy the new cache"]'),
      (el) => getComputedStyle(el).display === "list-item",
    ),
  );
  up(word("Artifacts")[0], (el) => getComputedStyle(el).position === "fixed").remove();
  up(word("+0")[0], (el) => box(el).width > 90).remove();
  for (const el of word("2")) if (Math.round(box(el).height) === 15) el.remove();
  for (const el of all)
    if (box(el).height === 38 && getComputedStyle(el).position === "fixed" && box(el).left > 1000)
      el.remove();
  for (const el of word("CW")) {
    for (let at = el.parentElement; box(at).width < 60; at = at.parentElement)
      at.style.width = "17px";
    el.remove();
  }
  for (const name of ["Yesterday", "Previous 7 days"])
    document.querySelector(`[data-section="${name}"]`).remove();
  const first = word("New thread")[0].parentElement;
  first.dataset.first = "";
  first.parentElement.dataset.card = "";
  const steps = ["Running e2e tests", "Reading routes.ts"];
  word("Using tool").forEach((el, index) => {
    for (let at = el, i = 0; i < 2; i++, at = at.parentElement) at.style.width = "auto";
    el.textContent = steps[index];
  });
  for (const el of word("Reading changelog md")) el.textContent = "Reading changelog.md";
  const row = box(document.querySelector('[data-row="Persist sign-in sessions"]'));
  return { top: row.top - 34, bottom: row.bottom, right: 256 };
});
await page.waitForTimeout(300);
const shot = await page.screenshot();
await browser.close();

const { data, info } = await sharp(shot).removeAlpha().raw().toBuffer({ resolveWithObject: true });
for (let at = 0; at < data.length; at += 3) {
  const x = ((at / 3) % info.width) / scale;
  const y = Math.floor(at / 3 / info.width) / scale;
  const [r, g, b] = [data[at], data[at + 1], data[at + 2]];
  if (x < amber.right && y > amber.top && y < amber.bottom && r - b > 40) continue;
  data.fill(Math.round(0.3 * r + 0.59 * g + 0.11 * b), at, at + 3);
}
const write = async (name, make) => {
  const drawn = await make(sharp(data, { raw: info }))
    .png()
    .toBuffer();
  await sharp(drawn)
    .avif({ quality: 62, effort: 6, chromaSubsampling: "4:4:4" })
    .toFile(NodePath.join(here, "art", `${name}.avif`));
  if (name === "app")
    await sharp(drawn)
      .webp({ quality: 84 })
      .toFile(NodePath.join(here, "art", `${name}.webp`));
};
await Promise.all([
  write("app", (image) => image.resize({ width: width * 2 })),
  write("app-phone", (image) => image.extract({ left: 0, top: 114, width: 762, height: 960 })),
]);
console.log(amber);
