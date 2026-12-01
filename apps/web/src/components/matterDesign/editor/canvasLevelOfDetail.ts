// The canvas's level of detail. Zoomed out, many frames share the screen and every pan or zoom step
// would paint and raster all of them again, so the world becomes one composited layer: the
// compositor moves and scales its raster, and only content that changes is rastered again.
// Zoomed in, few frames show and the world paints as usual, sharp at every step.

/** Below this zoom the world is composited. */
const CANVAS_LOD_ZOOM = 0.3;
/** Above this zoom it stops being composited (a gap, so a zoom resting near the edge holds). */
const CANVAS_LOD_EXIT_ZOOM = 0.36;
/** Set on the world while it is composited (design-editor.css gives it `will-change`). */
export const CANVAS_LOD_ATTRIBUTE = "data-canvas-lod";

export type CanvasLevelOfDetail = {
  /** The live camera's zoom changed. */
  zoom: (zoom: number) => void;
  /** The camera came to rest at `zoom`. */
  settle: (zoom: number) => void;
  /** Another camera takes the world (a page switch): it paints as usual until told otherwise. */
  dispose: () => void;
};

export function createCanvasLevelOfDetail(world: HTMLElement): CanvasLevelOfDetail {
  /** The zoom the composited layer was made at; null while the world paints as usual. */
  let layerZoom: number | null = null;
  let remake = 0;
  const set = (on: boolean) => world.toggleAttribute(CANVAS_LOD_ATTRIBUTE, on);
  return {
    zoom: (zoom) => {
      const on = zoom < (layerZoom === null ? CANVAS_LOD_ZOOM : CANVAS_LOD_EXIT_ZOOM);
      if (on === (layerZoom !== null)) return;
      cancelAnimationFrame(remake);
      layerZoom = on ? zoom : null;
      set(on);
    },
    settle: (zoom) => {
      // A layer keeps the scale it was rastered at; after zooming far out it is made again at
      // this one, so its raster (and memory) follows the zoom down. One frame paints it as usual.
      if (layerZoom === null || zoom > layerZoom / 2) return;
      layerZoom = zoom;
      set(false);
      cancelAnimationFrame(remake);
      remake = requestAnimationFrame(() => {
        remake = requestAnimationFrame(() => {
          if (layerZoom !== null) set(true);
        });
      });
    },
    dispose: () => {
      cancelAnimationFrame(remake);
      layerZoom = null;
      set(false);
    },
  };
}
