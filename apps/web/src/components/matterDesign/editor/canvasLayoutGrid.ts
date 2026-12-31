// A frame's layout grid as geometry: stretched column and row bands, the edges moves and resizes
// snap to, and the grid ⇧G gives a frame that has none.

import type { CanvasFrameLayoutPatch } from "@t3tools/contracts/matterDesign/canvasLibrary";
import type {
  DesignFrame,
  DesignLayoutGrid,
  DesignLayoutGridTrack,
} from "@t3tools/contracts/matterDesign/designCanvas";
import type { CanvasEditorApi } from "./CanvasEditorContext";
import type { ResizeHandle } from "./canvasGestures";
import type { Point, WorldRect } from "./canvasMeasure";

/** One column or row, frame-relative in design pixels along its axis. */
type LayoutGridBand = { start: number; size: number };

/** Screen pixels within which an edge snaps to a grid line. */
export const LAYOUT_GRID_SNAP_DISTANCE = 6;

/** `count` tracks stretched over `length` between the margins; none when they do not fit. */
export function layoutGridTrackBands(
  track: DesignLayoutGridTrack,
  length: number,
): LayoutGridBand[] {
  const size = (length - 2 * track.margin - (track.count - 1) * track.gutter) / track.count;
  if (!(size > 0)) return [];
  return Array.from({ length: track.count }, (_, index) => ({
    start: track.margin + index * (size + track.gutter),
    size,
  }));
}

export function layoutGridBands(
  grid: DesignLayoutGrid,
  frame: Pick<DesignFrame, "width" | "height">,
) {
  return {
    columns: grid.columns ? layoutGridTrackBands(grid.columns, frame.width) : [],
    rows: grid.rows ? layoutGridTrackBands(grid.rows, frame.height) : [],
  };
}

const bandEdges = (bands: readonly LayoutGridBand[]) =>
  [...new Set(bands.flatMap((band) => [band.start, band.start + band.size]))].toSorted(
    (a, b) => a - b,
  );

/** The frame-relative lines a shown grid offers to snapping; null when it shows none. */
export function layoutGridEdges(
  frame: Pick<DesignFrame, "width" | "height" | "layoutGrid">,
): { x: number[]; y: number[] } | null {
  if (!frame.layoutGrid?.visible) return null;
  const { columns, rows } = layoutGridBands(frame.layoutGrid, frame);
  if (columns.length === 0 && rows.length === 0) return null;
  return { x: bandEdges(columns), y: bandEdges(rows) };
}

/** The smallest shift (within `distance`) that puts one of `values` on an edge, else 0. */
export function snapShift(
  edges: readonly number[],
  values: readonly number[],
  distance: number,
): number {
  let best = 0;
  let bestDistance = distance;
  for (const value of values)
    for (const edge of edges) {
      const shift = edge - value;
      if (Math.abs(shift) <= bestDistance) {
        best = shift;
        bestDistance = Math.abs(shift);
      }
    }
  return best;
}

/** How far a moved box (frame-relative) shifts so its nearest side lands on a grid edge. */
export function snapMove(
  box: WorldRect,
  edges: { x: readonly number[]; y: readonly number[] },
  distance: number,
): Point {
  return {
    x: snapShift(edges.x, [box.x, box.x + box.width], distance),
    y: snapShift(edges.y, [box.y, box.y + box.height], distance),
  };
}

/** A resized box (frame-relative) with the sides `handle` drags put on nearby grid edges. */
export function snapResize(
  box: WorldRect,
  handle: ResizeHandle,
  edges: { x: readonly number[]; y: readonly number[] },
  distance: number,
): WorldRect {
  let { x, y, width, height } = box;
  if (handle.includes("e")) width += snapShift(edges.x, [x + width], distance);
  else if (handle.includes("w")) {
    const shift = snapShift(edges.x, [x], distance);
    if (width - shift > 0) {
      x += shift;
      width -= shift;
    }
  }
  if (handle.includes("s")) height += snapShift(edges.y, [y + height], distance);
  else if (handle.includes("n")) {
    const shift = snapShift(edges.y, [y], distance);
    if (height - shift > 0) {
      y += shift;
      height -= shift;
    }
  }
  return { x, y, width: Math.max(1, width), height: Math.max(1, height) };
}

/** Four columns on phone-sized frames, twelve on wider ones. */
export function defaultLayoutGrid(width: number): DesignLayoutGrid {
  return width < 600
    ? { columns: { count: 4, gutter: 16, margin: 16 }, visible: true }
    : { columns: { count: 12, gutter: 20, margin: 20 }, visible: true };
}

/**
 * ⇧G on the frames of the selection: shows their grids if the first frame's is hidden (making
 * the default grid where a frame has none), else hides them.
 */
export function toggleLayoutGridPatches(
  frames: readonly Pick<DesignFrame, "id" | "width" | "layoutGrid">[],
): CanvasFrameLayoutPatch[] {
  const show = !frames[0]?.layoutGrid?.visible;
  return frames.flatMap((frame) => {
    if ((frame.layoutGrid?.visible ?? false) === show) return [];
    return [
      {
        id: frame.id,
        layoutGrid: frame.layoutGrid
          ? { ...frame.layoutGrid, visible: show }
          : defaultLayoutGrid(frame.width),
      },
    ];
  });
}

/** ⇧G: one undo step over the frames the selection is in. Resolves whether grids now show. */
export async function toggleSelectionLayoutGrids(
  editor: Pick<CanvasEditorApi, "selection" | "frame" | "run" | "readOnly">,
): Promise<boolean | null> {
  if (editor.readOnly) return null;
  const frames = [...new Set(editor.selection.map((item) => item.frameId))].flatMap((id) => {
    const frame = editor.frame(id);
    return frame ? [frame] : [];
  });
  const patches = toggleLayoutGridPatches(frames);
  if (patches.length === 0) return null;
  const saved = await editor.run({ kind: "layout", frames: patches });
  return saved ? patches[0]!.layoutGrid?.visible === true : null;
}
