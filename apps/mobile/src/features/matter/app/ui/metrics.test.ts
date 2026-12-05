import { describe, expect, it } from "vite-plus/test";

import { themeColorContrastRatio } from "../../../../lib/mobileTheme";
import { hitSlopFor, layoutMarginForWidth, readableTint } from "./metrics";

describe("layoutMarginForWidth", () => {
  it("keeps 16pt on phones under 414pt and widens to 20pt from there", () => {
    expect(layoutMarginForWidth(375)).toBe(16);
    expect(layoutMarginForWidth(393)).toBe(16);
    expect(layoutMarginForWidth(402)).toBe(16);
    expect(layoutMarginForWidth(414)).toBe(20);
    expect(layoutMarginForWidth(440)).toBe(20);
    expect(layoutMarginForWidth(1024)).toBe(20);
  });
});

describe("readableTint", () => {
  const darkCards = ["#000000", "#1c1c1e", "#2c2c2e"];
  const lightCards = ["#ffffff", "#f2f2f7"];

  it("lifts the default dark accent to 4.5:1 on every dark grouped surface", () => {
    const tint = readableTint("#346bf1", "dark");
    expect(themeColorContrastRatio("#346bf1", "#1c1c1e")).toBeLessThan(4.5);
    for (const surface of darkCards) {
      expect(themeColorContrastRatio(tint, surface)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("keeps an accent that already reads, so the theme's blue stays the theme's", () => {
    expect(readableTint("#1b4ed8", "light")).toBe("#1b4ed8");
  });

  it("darkens a pale accent in light mode", () => {
    const tint = readableTint("#ffcc00", "light");
    for (const surface of lightCards) {
      expect(themeColorContrastRatio(tint, surface)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("reads at 4.5:1 on a tinted button's fill over dark cards and sheets", () => {
    const tint = readableTint("#346bf1", "dark", "tintedFill");
    for (const fill of ["#1c1c1f", "#323236", "#3e3e42"]) {
      expect(themeColorContrastRatio(tint, fill)).toBeGreaterThanOrEqual(4.5);
    }
    expect(
      themeColorContrastRatio(readableTint("#1b4ed8", "light", "tintedFill"), "#e3e3e9"),
    ).toBeGreaterThanOrEqual(4.5);
  });

  it("stays blue rather than greying out", () => {
    const [red, green, blue] = [1, 3, 5].map((index) =>
      Number.parseInt(readableTint("#346bf1", "dark").slice(index, index + 2), 16),
    );
    expect(blue).toBeGreaterThan((red ?? 0) + 60);
    expect(blue).toBeGreaterThan(green ?? 0);
  });
});

describe("hitSlopFor", () => {
  it("grows a 34pt capsule to a 44pt target and leaves taller controls alone", () => {
    expect(34 + 2 * hitSlopFor(34)).toBeGreaterThanOrEqual(44);
    expect(hitSlopFor(50)).toBe(0);
  });
});
