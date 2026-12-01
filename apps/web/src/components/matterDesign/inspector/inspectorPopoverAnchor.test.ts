import { describe, expect, it } from "vite-plus/test";

import { rowsBesideTrigger } from "./inspectorPopoverAnchor";

const GRID = { row: 92, gap: 6, chrome: 60, min: 2, max: 4 };

describe("rowsBesideTrigger", () => {
  it("opens down with every row when the room below holds them", () => {
    expect(rowsBesideTrigger({ below: 700, above: 100 }, GRID)).toEqual({
      align: "start",
      rows: 4,
    });
  });

  it("opens up from a low trigger instead of rising over the window's top", () => {
    expect(rowsBesideTrigger({ below: 340, above: 420 }, GRID)).toEqual({ align: "end", rows: 3 });
  });

  it("shows fewer whole rows when neither side holds them all, never under the minimum", () => {
    expect(rowsBesideTrigger({ below: 300, above: 250 }, GRID)).toEqual({
      align: "start",
      rows: 2,
    });
    expect(rowsBesideTrigger({ below: 80, above: 80 }, GRID)).toEqual({ align: "start", rows: 2 });
  });

  it("falls back to the full grid outside an inspector", () => {
    expect(rowsBesideTrigger(null, GRID)).toEqual({ align: "start", rows: 4 });
  });
});
