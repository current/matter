// Editor guides over the frames: each frame's shown layout grid as tinted column and row bands,
// and the 1px pixel grid from 800% zoom. Both are placed with the camera's CSS variables, so
// pans and zooms move them without a render.

import type { DesignFrame } from "@t3tools/contracts/matterDesign/designCanvas";
import { memo, useLayoutEffect, useRef, type CSSProperties } from "react";
import { selectionKey } from "../canvasStores";
import { useCanvasEditor } from "./CanvasEditorContext";
import { layoutGridBands } from "./canvasLayoutGrid";
import { PIXEL_GRID_MIN_ZOOM, useCanvasPixelGrid } from "./canvasPixelGrid";

const X = "var(--canvas-x)";
const Y = "var(--canvas-y)";
const Z = "var(--canvas-zoom)";
const length = (value: number) => `calc(${value}px * ${Z})`;
const PIXEL_LINE = "color-mix(in srgb, var(--muted-foreground) 25%, transparent)";

/**
 * A frame's grid box; `data-canvas-box` lets a frame drag's preview carry it along. Bands are
 * faint so a column and a row crossing stay near a tenth of the content's contrast.
 */
function FrameLayoutGrid({ frame }: { frame: DesignFrame }) {
  const { columns, rows } = layoutGridBands(frame.layoutGrid!, frame);
  return (
    <div
      data-canvas-box={selectionKey({ kind: "frame", frameId: frame.id })}
      data-canvas-layout-grid={frame.id}
      className="absolute overflow-hidden"
      style={{
        left: `calc(${X} + (${frame.x}px + var(--canvas-box-dx, 0px)) * ${Z})`,
        top: `calc(${Y} + (${frame.y}px + var(--canvas-box-dy, 0px)) * ${Z})`,
        width: length(frame.width),
        height: length(frame.height),
      }}
    >
      {columns.map((band) => (
        <div
          key={`c${band.start}`}
          className="absolute inset-y-0 bg-destructive/6"
          style={{ left: length(band.start), width: length(band.size) }}
        />
      ))}
      {rows.map((band) => (
        <div
          key={`r${band.start}`}
          className="absolute inset-x-0 bg-destructive/6"
          style={{ top: length(band.start), height: length(band.size) }}
        />
      ))}
    </div>
  );
}

const PIXEL_GRID_STYLE: CSSProperties = {
  backgroundImage: `linear-gradient(to right, ${PIXEL_LINE} 1px, transparent 1px), linear-gradient(to bottom, ${PIXEL_LINE} 1px, transparent 1px)`,
  backgroundSize: `${length(1)} ${length(1)}`,
  backgroundPosition: `${X} ${Y}`,
};

/** One element; the camera subscription only flips `hidden` when the zoom crosses 800%. */
function PixelGrid() {
  const { camera } = useCanvasEditor();
  const element = useRef<HTMLDivElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the live camera, which zooms outside React
  useLayoutEffect(() => {
    const show = (zoom: number) => {
      if (element.current) element.current.hidden = zoom < PIXEL_GRID_MIN_ZOOM;
    };
    show(camera.get().zoom);
    return camera.subscribe((view) => show(view.zoom));
  }, [camera]);
  return (
    <div
      ref={element}
      data-canvas-pixel-grid=""
      className="absolute inset-0"
      style={PIXEL_GRID_STYLE}
    />
  );
}

export const CanvasLayoutGrids = memo(function CanvasLayoutGrids({
  frames,
}: {
  frames: readonly DesignFrame[];
}) {
  const pixelGrid = useCanvasPixelGrid((state) => state.shown);
  return (
    <>
      {pixelGrid && <PixelGrid />}
      {frames.map((frame) =>
        frame.layoutGrid?.visible && !frame.hidden ? (
          <FrameLayoutGrid key={frame.id} frame={frame} />
        ) : null,
      )}
    </>
  );
});
