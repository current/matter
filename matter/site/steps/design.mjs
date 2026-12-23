/** Closes the sidebar and fills the canvas with the three screens. */
export default async (page) => {
  await page.getByText("Booked").first().waitFor();
  await page.waitForTimeout(2_500);
  await page.keyboard.press("Meta+b");
  await page.waitForTimeout(900);
  await page.mouse.click(900, 60);
  await page.keyboard.press("Shift+Digit1");
  await page.waitForTimeout(1_500);
};
