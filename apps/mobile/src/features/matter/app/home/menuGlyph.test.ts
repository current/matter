import { describe, expect, it } from "vite-plus/test";

import { MENU_GLYPH_BOX, menuGlyphPath, menuGlyphProgress } from "./menuGlyph";

const numbers = (path: string) => (path.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);

describe("menuGlyphPath", () => {
  it("draws three lines closed, with no arrowhead", () => {
    expect(menuGlyphPath(0)).toBe("M2.25 3.1Q10 3.1 17.75 3.1M2.25 10L17.75 10M2.25 16.9L9.8 16.9");
  });

  it("draws a bar and a left arrow open", () => {
    const open = menuGlyphPath(1);
    expect(open.startsWith("M2.5 17Q2.5 10 2.5 3")).toBe(true);
    expect(open).toContain("M8.5 10L18 10");
    expect(open).toContain("M12.5 6L8.5 10L12.5 14");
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

  it("leads the slide and is whole before the drawer settles", () => {
    expect(menuGlyphProgress(0)).toBe(0);
    expect(menuGlyphProgress(0.2)).toBeGreaterThan(0.35);
    expect(menuGlyphProgress(0.9)).toBe(1);
    expect(menuGlyphProgress(1.2)).toBe(1);
  });
});
