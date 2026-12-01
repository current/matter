import type { CanvasComponent, DesignFrame } from "@t3tools/contracts";
import {
  designFrameNodes,
  materializeDesignInstance,
} from "@t3tools/shared/matterDesign/designCanvasComponents";
import { DESIGN_LAYER_ATTRIBUTE } from "@t3tools/shared/matterDesign/designCanvasLayers";
import { memo, useLayoutEffect, useRef } from "react";
import {
  renderDesignFrame,
  type DesignRenderContext,
} from "~/components/matterDesign/lib/designCanvas";
import { canvasId } from "../editor/canvasClipboard";

/** The thumbnail box, in CSS px. */
const THUMB_WIDTH = 64;
const THUMB_HEIGHT = 40;
const THUMB_PADDING = 5;
/** A main wider than this many times its height is laid out narrower (never under the minimum). */
const WIDE_RATIO = 4.5;
const MIN_LAYOUT_WIDTH = 220;

/**
 * A component's main drawn alone as an instance would be, cropped to its bounds and fitted to the
 * box. It lays out at its frame's width so percentages resolve; one filling a wide frame (a
 * full-width button) is laid out again narrower, so the thumbnail shows content, not a sliver.
 */
export const CanvasComponentThumb = memo(function CanvasComponentThumb({
  frame,
  component,
  context,
}: {
  /** The frame holding the main; a new frame object is the only thing that redraws it. */
  frame: DesignFrame | undefined;
  component: Pick<CanvasComponent, "id" | "layerId">;
  context: DesignRenderContext;
}) {
  const host = useRef<HTMLDivElement>(null);
  const tile = useRef<HTMLSpanElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- renders the main into a shadow root React does not own, then measures it to fit the box
  useLayoutEffect(() => {
    const element = host.current!;
    const shadow = element.shadowRoot ?? element.attachShadow({ mode: "open" });
    const nodes = frame ? designFrameNodes(frame) : null;
    const tree =
      nodes?.get(component.layerId)?.type === "element"
        ? materializeDesignInstance({
            componentId: component.id,
            main: { nodes, rootId: component.layerId },
            newId: () => canvasId("thumb"),
          })
        : null;
    element.style.transform = "";
    if (!tree) {
      shadow.replaceChildren();
      return;
    }
    // The main sits on its frame's own ground (so dark text on a light page stays legible): the
    // tile takes the root's colour under the frame's style, then the main is laid out without it.
    const renderer = renderDesignFrame(
      shadow,
      { layers: tree, ...(frame?.style ? { style: frame.style } : {}) },
      context,
    );
    const ground = getComputedStyle(renderer.root).backgroundColor;
    if (frame?.style) renderer.update({ layers: tree }, context);
    renderer.root.style.background = "transparent";
    if (tile.current)
      tile.current.style.backgroundColor = ground === "rgba(0, 0, 0, 0)" ? "" : ground;
    const main = shadow.querySelector(
      `[${DESIGN_LAYER_ATTRIBUTE}="${CSS.escape(tree.roots[0]!)}"]`,
    );
    if (!main) return;
    element.style.width = `${frame?.width ?? THUMB_WIDTH}px`;
    let box = main.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return;
    if (box.width > box.height * WIDE_RATIO && box.width > MIN_LAYOUT_WIDTH) {
      element.style.width = `${Math.max(MIN_LAYOUT_WIDTH, Math.ceil(box.height * WIDE_RATIO))}px`;
      box = main.getBoundingClientRect();
    }
    const origin = element.getBoundingClientRect();
    const scale = Math.min(
      1,
      (THUMB_WIDTH - THUMB_PADDING * 2) / box.width,
      (THUMB_HEIGHT - THUMB_PADDING * 2) / box.height,
    );
    const left = (box.left - origin.left) * scale;
    const top = (box.top - origin.top) * scale;
    const x = (THUMB_WIDTH - box.width * scale) / 2 - left;
    const y = (THUMB_HEIGHT - box.height * scale) / 2 - top;
    element.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
  }, [component.id, component.layerId, context, frame]);
  return (
    <span
      ref={tile}
      aria-hidden
      className="relative block h-10 w-16 shrink-0 overflow-hidden rounded-sm bg-muted outline outline-1 -outline-offset-1 outline-border dark:brightness-90"
    >
      <div
        ref={host}
        inert
        className="absolute top-0 left-0 origin-top-left"
        style={{ width: frame?.width ?? THUMB_WIDTH, height: frame?.height ?? THUMB_HEIGHT }}
      />
    </span>
  );
});
