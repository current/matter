import { describe, expect, it } from "vite-plus/test";

import { MENU_GLYPH_BOX, menuGlyphPath } from "./menuGlyph";

const numbers = (path: string) => (path.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);

describe("menuGlyphPath", () => {
  it("draws three lines closed, with no arrowhead", () => {
    expect(menuGlyphPath(0)).toBe("M1.5 3Q10 3 18.5 3M1.5 10L18.5 10M1.5 17L11 17");
  });

  it("draws a bar and a left arrow open", () => {
    const open = menuGlyphPath(1);
    expect(open.startsWith("M2 17.5Q2 10 2 2.5")).toBe(true);
    expect(open).toContain("M8.5 10L19 10");
    expect(open).toContain("M13 5.5L8.5 10L13 14.5");
  });

  it("clamps progress outside 0…1 so an overdrag holds the open glyph", () => {
    expect(menuGlyphPath(-0.2)).toBe(menuGlyphPath(0));
    expect(menuGlyphPath(1.3)).toBe(menuGlyphPath(1));
  });

  it("moves every stroke continuously and stays inside its box", () => {
    let previous = numbers(menuGlyphPath(0));
    for (let step = 1; step <= 40; step += 1) {
      const path = menuGlyphPath(step / 40);
      const values = numbers(path);
      for (const value of values) {
        expect(value).toBeGreaterThanOrEqual(-0.5);
        expect(value).toBeLessThanOrEqual(MENU_GLYPH_BOX + 0.5);
      }
      if (values.length === previous.length) {
        const jump = Math.max(...values.map((value, index) => Math.abs(value - previous[index]!)));
        expect(jump).toBeLessThan(1.6);
      }
      previous = values;
    }
  });
});
