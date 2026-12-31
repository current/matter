// A frame's breakpoints show beside it on the canvas, each as its own rendering of the frame at
// that width, in a row to its right (widest first). They are views, not frames: they move with
// the frame, cull like frames and select layers of the frame itself.

import type {
  DesignFrame,
  DesignFrameBreakpoint,
} from "@t3tools/contracts/matterDesign/designCanvas";
import { designFrameHeightAt } from "@t3tools/shared/matterDesign/designCanvasBreakpoints";

/** Where a breakpoint view of a frame registers its DOM (the frame itself registers its ID). */
export const canvasViewKey = (frameId: string, width: number | null) =>
  width === null ? frameId : `${frameId}@${width}`;

/** World pixels between a frame and its first breakpoint view, and between views. */
const CANVAS_BREAKPOINT_VIEW_GAP = 80;

export type CanvasBreakpointViewRect = {
  breakpoint: DesignFrameBreakpoint;
  /** The view's registry and culler key. */
  key: string;
  /** From the frame's right edge to the view's left edge. */
  offset: number;
  x: number;
  y: number;
  width: number;
  height: number;
};

type Placed = Pick<DesignFrame, "id" | "x" | "y" | "width" | "height" | "breakpoints">;

/** Where each of a frame's breakpoint views sits on the world, widest first. */
export function canvasBreakpointViewRects(frame: Placed): CanvasBreakpointViewRect[] {
  const views: CanvasBreakpointViewRect[] = [];
  let offset = CANVAS_BREAKPOINT_VIEW_GAP;
  for (const breakpoint of [...(frame.breakpoints ?? [])].toSorted((a, b) => b.width - a.width)) {
    views.push({
      breakpoint,
      key: canvasViewKey(frame.id, breakpoint.width),
      offset,
      x: frame.x + frame.width + offset,
      y: frame.y,
      width: breakpoint.width,
      height: designFrameHeightAt(frame, breakpoint.width),
    });
    offset += breakpoint.width + CANVAS_BREAKPOINT_VIEW_GAP;
  }
  return views;
}

/**
 * What lies under a world point, front-most first: a frame (`breakpoint` null) or one of its
 * breakpoint views (`breakpoint` its width), with the point in that rendering's pixels.
 */
export function canvasRenderingAt<F extends Placed>(
  frames: readonly F[],
  world: { x: number; y: number },
): { frame: F; breakpoint: number | null; x: number; y: number } | null {
  const inside = (rect: { x: number; y: number; width: number; height: number }) =>
    world.x >= rect.x &&
    world.y >= rect.y &&
    world.x <= rect.x + rect.width &&
    world.y <= rect.y + rect.height;
  for (let at = frames.length - 1; at >= 0; at--) {
    const frame = frames[at]!;
    if (frame.breakpoints?.length)
      for (const view of canvasBreakpointViewRects(frame))
        if (inside(view))
          return {
            frame,
            breakpoint: view.breakpoint.width,
            x: world.x - view.x,
            y: world.y - view.y,
          };
    if (inside(frame))
      return { frame, breakpoint: null, x: world.x - frame.x, y: world.y - frame.y };
  }
  return null;
}
