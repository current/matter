import { describe, expect, it } from "vite-plus/test";
import {
  defaultLayoutGrid,
  layoutGridBands,
  layoutGridEdges,
  layoutGridTrackBands,
  snapMove,
  snapResize,
  snapShift,
  toggleLayoutGridPatches,
} from "./canvasLayoutGrid";

describe("layout grid bands", () => {
  it("stretches columns between the margins with gutters between them", () => {
    // (400 − 2·20 − 3·20) / 4 = 75
    expect(layoutGridTrackBands({ count: 4, gutter: 20, margin: 20 }, 400)).toEqual([
      { start: 20, size: 75 },
      { start: 115, size: 75 },
      { start: 210, size: 75 },
      { start: 305, size: 75 },
    ]);
    expect(layoutGridTrackBands({ count: 1, gutter: 40, margin: 0 }, 300)).toEqual([
      { start: 0, size: 300 },
    ]);
  });

  it("draws nothing when the margins and gutters leave no room", () => {
    expect(layoutGridTrackBands({ count: 12, gutter: 20, margin: 20 }, 240)).toEqual([]);
  });

  it("lays columns across the width and rows down the height", () => {
    const bands = layoutGridBands(
      {
        columns: { count: 2, gutter: 0, margin: 0 },
        rows: { count: 3, gutter: 0, margin: 0 },
        visible: true,
      },
      { width: 200, height: 300 },
    );
    expect(bands.columns.map((band) => band.size)).toEqual([100, 100]);
    expect(bands.rows.map((band) => band.start)).toEqual([0, 100, 200]);
  });

  it("offers edges only for a shown grid", () => {
    const grid = { columns: { count: 2, gutter: 20, margin: 10 }, visible: true };
    // (200 − 20 − 20) / 2 = 80: columns 10–90 and 110–190.
    expect(layoutGridEdges({ width: 200, height: 100, layoutGrid: grid })).toEqual({
      x: [10, 90, 110, 190],
      y: [],
    });
    expect(
      layoutGridEdges({ width: 200, height: 100, layoutGrid: { ...grid, visible: false } }),
    ).toBeNull();
    expect(layoutGridEdges({ width: 200, height: 100 })).toBeNull();
  });
});

describe("snapping to layout grid edges", () => {
  const edges = { x: [10, 90, 110, 190], y: [0, 50] };

  it("takes the nearest edge within reach, else stays put", () => {
    expect(snapShift([10, 90], [93], 6)).toBe(-3);
    expect(snapShift([10, 90], [5, 88], 6)).toBe(2);
    expect(snapShift([10, 90], [50], 6)).toBe(0);
  });

  it("snaps a moved box by whichever side is closer to a column edge", () => {
    expect(snapMove({ x: 12, y: 30, width: 40, height: 10 }, edges, 6)).toEqual({ x: -2, y: 0 });
    // The right side (62 + 50 = 112) is 2 from 110.
    expect(snapMove({ x: 62, y: 47, width: 50, height: 10 }, edges, 6)).toEqual({ x: -2, y: 3 });
  });

  it("snaps only the sides a resize handle drags", () => {
    expect(snapResize({ x: 12, y: 0, width: 75, height: 20 }, "e", edges, 6)).toEqual({
      x: 12,
      y: 0,
      width: 78,
      height: 20,
    });
    expect(snapResize({ x: 107, y: 3, width: 40, height: 44 }, "nw", edges, 6)).toEqual({
      x: 110,
      y: 0,
      width: 37,
      height: 47,
    });
  });
});

describe("⇧G", () => {
  it("adds the default grid to a frame without one and flips shown grids together", () => {
    expect(toggleLayoutGridPatches([{ id: "phone", width: 375 }])).toEqual([
      { id: "phone", layoutGrid: defaultLayoutGrid(375) },
    ]);
    expect(defaultLayoutGrid(1440).columns?.count).toBe(12);
    const shown = { columns: { count: 4, gutter: 8, margin: 8 }, visible: true };
    expect(
      toggleLayoutGridPatches([
        { id: "a", width: 400, layoutGrid: shown },
        { id: "b", width: 400, layoutGrid: { ...shown, visible: false } },
      ]),
    ).toEqual([{ id: "a", layoutGrid: { ...shown, visible: false } }]);
  });
});
