// What both capture steps share: lifting a named piece, and a picture of it to check against.

import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { createLifter } from "./lift.mjs";

const out = NodePath.join(import.meta.dirname, "../../../../../.t3/site-window");
export const WINDOW = '[data-slot="sidebar-wrapper"]';
export const PAGE = 'main[data-slot="sidebar-inset"]';

export async function start(page, set) {
  NodeFS.mkdirSync(out, { recursive: true });
  page.setDefaultTimeout(6_000);
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  const { lift, styles } = createLifter(set[0]);
  const pieces = {};
  const take = async (name, selector = WINDOW, fluid = false) => {
    // A focused row shows its menu button in place of its state.
    await page.evaluate(() => document.activeElement?.blur());
    await page.waitForTimeout(150);
    await page
      .locator(selector)
      .first()
      .screenshot({ path: NodePath.join(out, `${name}.png`) });
    pieces[name] = await lift(page, selector, fluid);
    NodeFS.writeFileSync(
      NodePath.join(out, `${set}.json`),
      JSON.stringify({ pieces, css: styles() }),
    );
    console.error(`[lift] ${name} ${Math.round(pieces[name].length / 1024)} KB`);
  };
  /** The Mac window's buttons and where its sidebar toggle sits; the browser has neither. */
  const chrome = async () => {
    await page.addStyleTag({
      content: `[data-sidebar-control]{translate:80px 0}
        [data-slot="sidebar-wrapper"]::before{content:"";position:absolute;z-index:60;left:13px;top:13px;width:52px;height:12px;
        background:radial-gradient(circle at 6px 6px,#ff5f57 5.6px,transparent 6.1px),radial-gradient(circle at 26px 6px,#febc2e 5.6px,transparent 6.1px),radial-gradient(circle at 46px 6px,#28c840 5.6px,transparent 6.1px)}`,
    });
    await page.mouse.move(700, 5);
  };
  const open = async (title) => {
    await page.locator(`[data-app-sidebar] button[aria-label="${title}"]`).first().click();
    await page.mouse.move(700, 5);
    await page.waitForTimeout(1_000);
  };
  const go = async (path) => {
    await page.goto(new URL(path, page.url()).href);
    await page.waitForTimeout(2_500);
    await chrome();
  };
  return { take, chrome, open, go };
}
