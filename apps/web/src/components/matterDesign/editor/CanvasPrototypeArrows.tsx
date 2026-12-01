import type { DesignFrame } from "@t3tools/contracts";
import { designFrameLinks } from "@t3tools/shared/matterDesign/designCanvasPrototype";
import { memo, useLayoutEffect, useState, type RefObject } from "react";

import { selectionKey } from "../canvasStores";
import { useCanvasEditor } from "./CanvasEditorContext";
import { elementBox, screenToWorldRect, type WorldRect } from "./canvasMeasure";
import { prototypeArrow, useCanvasPrototypeStore } from "./canvasPrototype";

/** World → screen with the camera the viewport keeps in its variables, outside React. */
const CAMERA_TRANSFORM =
  "translate(var(--canvas-x, 0px), var(--canvas-y, 0px)) scale(var(--canvas-zoom, 1))";
/** Marks stay their screen size at any zoom. */
const screenSized = (x: number, y: number, rotate = 0) =>
  `translate(${x}px, ${y}px) scale(calc(1 / var(--canvas-zoom, 1))) rotate(${rotate}deg)`;

/**
 * The prototype's links, drawn while an inspector of this work shows the Prototype tab: each
 * linked layer outlined, with a curve to the edge of the frame it goes to. Boxes are measured in
 * world pixels, so the camera moving never needs a new measurement; moves and resizes hide them
 * until they settle.
 */
export const CanvasPrototypeArrows = memo(function CanvasPrototypeArrows({
  root,
  frames,
}: {
  root: RefObject<HTMLElement | null>;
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
  }, [camera, domVersion, elementFor, frames, linkKey, root]);

  if (links.length === 0) return null;
  const selected = new Set(selection.map(selectionKey));
  return (
    <svg
      aria-hidden
      data-canvas-prototype-arrows=""
      className="pointer-events-none absolute inset-0 size-full overflow-visible text-(--canvas-accent) [[data-canvas-gesture=drag]_&]:hidden [[data-canvas-gesture=resize]_&]:hidden"
    >
      <g style={{ transform: CAMERA_TRANSFORM }}>
        {links.map((link) => {
          const key = `${link.frameId}:${link.layerId}`;
          const box = boxes.get(key);
          const target = frameById.get(link.to);
          if (!box || !target) return null;
          const arrow = prototypeArrow(box, target);
          const active =
            selected.has(
              selectionKey({ kind: "layer", frameId: link.frameId, layerId: link.layerId }),
            ) || selected.has(selectionKey({ kind: "frame", frameId: link.to }));
          return (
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
              <path
                d={arrow.path}
                fill="none"
                stroke="currentColor"
                strokeWidth={active ? 2 : 1.5}
                vectorEffect="non-scaling-stroke"
              />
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
          );
        })}
      </g>
    </svg>
  );
});
