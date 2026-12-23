/** Opens Claude's usage from the status bar. */
export default async (page) => {
  await page.getByText("42% left").first().click();
  await page.waitForTimeout(700);
};
