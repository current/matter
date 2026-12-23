// The hero's moments and the limit band, answering the seeded question on the way. See README.md.

import { SHOWN_AS, limits, session, weekly } from "../../../../ui-shot-site.mjs";
import { start } from "./shared.mjs";

const COMPOSER = "[data-matter-composer]";

export default async (page) => {
  const { take, chrome, open } = await start(page, "hero");
  await chrome();
  await page.getByText("4 running").first().click();
  await page.mouse.move(700, 5);
  await page.waitForTimeout(900);
  await take("agents");
  await open("Persist sign-in sessions");
  await take("question");
  await page.getByText("Uses the database you already run").click();
  await page.mouse.move(700, 5);
  await page.waitForTimeout(500);
  await take("working");
  await page.waitForTimeout(4_500);
  await take("answered");
  const narrow = async (name) => {
    await page.setViewportSize({ width: 390, height: 760 });
    await page.waitForTimeout(1_000);
    await take(`${name}-narrow`, COMPOSER);
    await page.setViewportSize({ width: 1200, height: 760 });
    await page.waitForTimeout(800);
  };
  // After the switch the composer is this one: no band, the same model on the other account.
  await take("switched", COMPOSER);
  await narrow("switched");

  Object.assign(SHOWN_AS["replay-claude"], { displayName: "Claude personal", plan: "Claude Pro" });
  SHOWN_AS["replay-claude-v2"].plan = "Claude Max";
  SHOWN_AS["replay-claude"].usageLimits = limits(session(94, 1.6), weekly(58, 61));
  await page.reload();
  await page.waitForTimeout(3_000);
  await chrome();
  await take("limit", COMPOSER);
  await take("meters", "footer[data-matter-statusbar] .msb-end");
  await page.getByText("6% left").last().click();
  await page.waitForTimeout(700);
  await take("usage", ".mup");
  await page.keyboard.press("Escape");
  await narrow("limit");
};
