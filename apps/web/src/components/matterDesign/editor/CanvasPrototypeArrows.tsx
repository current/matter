import type { DesignFrame } from "@t3tools/contracts/matterDesign/designCanvas";
import { designFrameLinks } from "@t3tools/shared/matterDesign/designCanvasPrototype";
import { memo, useLayoutEffect, useState, type RefObject } from "react";
import { createPortal } from "react-dom";

import { selectionKey } from "../canvasStores";
import { useCanvasEditor } from "./CanvasEditorContext";
import { elementBox, screenToWorldRect, type WorldRect } from "./canvasMeasure";
import { prototypeArrow, useCanvasPrototypeStore } from "./canvasPrototype";

/** World → screen with the camera the viewport keeps in its variables, outside React. */
const CAMERA_TRANSFORM =
  "translate(var(--canvas-x, 0px), var(--canvas-y, 0px)) scale(var(--canvas-zoom, 1))";
const SVG_CLASS_NAME =
  "pointer-events-none absolute inset-0 size-full overflow-visible text-(--canvas-accent) [[data-canvas-gesture=drag]_&]:hidden [[data-canvas-gesture=resize]_&]:hidden";
/** Marks stay their screen size at any zoom. */
const screenSized = (x: number, y: number, rotate = 0) =>
  `translate(${x}px, ${y}px) scale(calc(1 / var(--canvas-zoom, 1))) rotate(${rotate}deg)`;

/**
 * Prototype links while an inspector of this work shows the Prototype tab: each linked layer
 * outlined, a curve from its frame's edge to the target frame. Curves sit in `underlay`, beneath
 * the frames, so one crossing a frame passes behind it; ends, outlines and a selected link's curve
 * (with a dashed leader to its layer) stay on top. Boxes are measured once, in world pixels.
 */
export const CanvasPrototypeArrows = memo(function CanvasPrototypeArrows({
  root,
  underlay,
  frames,
}: {
  root: RefObject<HTMLElement | null>;
  /** A layer beneath the frames, for the curves. */
  underlay: HTMLElement | null;
  /** The page's frames as shown. */
  frames: readonly DesignFrame[];
}) {
  const editor = useCanvasEditor();
  const { work, selection, domVersion, camera, elementFor } = editor;
  const shown = useCanvasPrototypeStore(
    (state) => state.tab === "prototype" && (state.inspectors[work.id] ?? 0) > 0,
  );
  const [boxes, setBoxes] = useState<ReadonlyMap<string, WorldRect>>(new Map());
  const frameById = new Map(frames.map((frame) => [frame.id, frame]));
  const links = shown
    ? frames.flatMap((frame) =>
        designFrameLinks(frame)
          .filter((link) => frameById.has(link.to))
          .map((link) => ({ ...link, frameId: frame.id })),
      )
    : [];
  const linkKey = links.map((link) => `${link.frameId}:${link.layerId}`).join(",");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the linked layers' rendered DOM a frame after it changes
  useLayoutEffect(() => {
    if (!linkKey) return;
    const id = requestAnimationFrame(() => {
      const element = root.current;
      if (!element) return;
      const origin = element.getBoundingClientRect();
      const view = camera.get();
      const next = new Map<string, WorldRect>();
      for (const key of linkKey.split(",")) {
        const [frameId, layerId] = key.split(":") as [string, string];
        const node = elementFor({ kind: "layer", frameId, layerId });
        const box = node ? elementBox(node, origin) : null;
        if (box) next.set(key, screenToWorldRect(box, view));
      }
      setBoxes(next);
    });
    return () => cancelAnimationFrame(id);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- an edit or a frame's first render moves the measured layers
  }, [camera, domVersion, elementFor, frames, linkKey, root]);

  if (links.length === 0) return null;
  const selected = new Set(selection.map(selectionKey));
  const drawn = links.flatMap((link) => {
    const key = `${link.frameId}:${link.layerId}`;
    const box = boxes.get(key);
    const target = frameById.get(link.to);
    if (!box || !target) return [];
    const arrow = prototypeArrow(box, target, frameById.get(link.frameId));
    const active =
      selected.has(selectionKey({ kind: "layer", frameId: link.frameId, layerId: link.layerId })) ||
      selected.has(selectionKey({ kind: "frame", frameId: link.to }));
    return [{ key, box, arrow, active }];
  });
  const curve = (item: (typeof drawn)[number]) => (
    <path
      key={item.key}
      d={item.arrow.path}
      fill="none"
      stroke="currentColor"
      strokeWidth={item.active ? 2 : 1.5}
      vectorEffect="non-scaling-stroke"
      className={item.active ? undefined : "opacity-70"}
    />
  );
  return (
    <>
      {underlay &&
        createPortal(
          <svg aria-hidden className={SVG_CLASS_NAME}>
            <g style={{ transform: CAMERA_TRANSFORM }}>
              {drawn.filter((item) => !item.active).map(curve)}
            </g>
          </svg>,
          underlay,
        )}
      <svg aria-hidden data-canvas-prototype-arrows="" className={SVG_CLASS_NAME}>
        <g style={{ transform: CAMERA_TRANSFORM }}>
          {drawn.map(({ key, box, arrow, active }) => (
            <g
              key={key}
              data-canvas-prototype-link={key}
              className={active ? "opacity-100" : "opacity-70"}
            >
              <rect
                x={box.x}
                y={box.y}
                width={box.width}
                height={box.height}
                fill="none"
                stroke="currentColor"
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
              />
              {active ? (
                <line
                  x1={Math.min(box.x + box.width, Math.max(box.x, arrow.start.x))}
                  y1={Math.min(box.y + box.height, Math.max(box.y, arrow.start.y))}
                  x2={arrow.start.x}
                  y2={arrow.start.y}
                  stroke="currentColor"
                  strokeWidth={1}
                  strokeDasharray="3 3"
                  vectorEffect="non-scaling-stroke"
                />
              ) : null}
              <circle
                r={3}
                fill="currentColor"
                style={{ transform: screenSized(arrow.start.x, arrow.start.y) }}
              />
              <path
                d="M 0 0 L -8 -4.5 L -8 4.5 Z"
                fill="currentColor"
                style={{ transform: screenSized(arrow.end.x, arrow.end.y, arrow.angle) }}
              />
            </g>
          ))}
          {drawn.filter((item) => item.active).map(curve)}
        </g>
      </svg>
    </>
  );
});
