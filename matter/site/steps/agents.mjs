/** Opens the row above the composer that lists the running agents. */
export default async (page) => {
  await page.getByText("4 running").first().click();
  await page.mouse.move(600, 300);
  await page.waitForTimeout(900);
};
