/** Closes the sidebar and fits the three screens on the canvas. */
export default async (page) => {
  await page.getByText("Booked").first().waitFor();
  await page.waitForTimeout(2_500);
  await page.keyboard.press("Meta+b");
  await page.waitForTimeout(900);
  await page.mouse.click(620, 1_000);
  await page.keyboard.press("Shift+Digit1");
  await page.waitForTimeout(900);
  await page.keyboard.press("Meta+Equal");
  await page.waitForTimeout(1_500);
};
