/** Dresses the page as the Mac window it is on a Mac: the traffic lights, and the toggle beside
 * them. `closed` closes the sidebar first. */
export const dress = async (page, { closed = false } = {}) => {
  if (closed) {
    await page.keyboard.press("Meta+b");
    await page.waitForTimeout(700);
  }
  await page.mouse.move(700, 300);
  await page.evaluate(() => {
    const beside = (node) => {
      if (node) node.style.translate = "66px 0";
    };
    beside(document.elementFromPoint(24, 20)?.closest("button"));
    // With the sidebar closed, the name follows the toggle.
    for (const node of document.querySelectorAll("a, span")) {
      const box = node.getBoundingClientRect();
      const named = node.textContent.trim() === "Matter" && box.width > 0 && box.bottom <= 38;
      if (named && node.childElementCount === 0)
        node.style.cssText += ";display:block;translate:66px 0";
    }
    const lights = document.createElement("div");
    lights.style.cssText =
      "position:fixed;left:18px;top:14px;display:flex;gap:8px;z-index:9999;pointer-events:none";
    for (const color of ["#ff5f57", "#febc2e", "#28c840"]) {
      const light = document.createElement("i");
      light.style.cssText = `width:12px;height:12px;border-radius:50%;background:${color}`;
      lights.append(light);
    }
    document.body.append(lights);
  });
  await page.waitForTimeout(600);
};

export default (page) => dress(page);
