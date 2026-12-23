// The Needs you page, answered in place until nothing waits, at two widths. See README.md.

import { PAGE, start } from "./shared.mjs";

export default async (page) => {
  const { take, go } = await start(page, "needs");
  await page.setViewportSize({ width: 1232, height: 640 });
  const both = async (name) => {
    await take(name, PAGE, true);
    await page.setViewportSize({ width: 390, height: 760 });
    await page.waitForTimeout(700);
    await take(`${name}-narrow`, PAGE, true);
    await page.setViewportSize({ width: 1232, height: 640 });
    await page.waitForTimeout(700);
  };
  await go("/needs-you");
  await both("needs-question");
  await page.getByText("Uses the database you already run").click();
  await page.waitForTimeout(400);
  await both("needs-picked");
  await page.getByRole("button", { name: "Submit" }).click();
  await page.mouse.move(700, 5);
  await page.waitForTimeout(1_500);
  await both("needs-approval");
  await page
    .getByRole("button", { name: /^(Approve|Allow)/ })
    .first()
    .click();
  await page.mouse.move(700, 5);
  await page.waitForTimeout(1_500);
  await both("needs-none");
};
