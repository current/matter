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
const THUMB_WIDTH = 56;
const THUMB_HEIGHT = 40;
const THUMB_PADDING = 4;

/**
 * A component's main drawn on its own, through the frame renderer, scaled down to fit the box and
 * centred. It renders the main as an instance would (its placement in its parent left out) at its
 * frame's width, so percentage widths resolve as on the canvas.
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
    renderDesignFrame(shadow, { layers: tree }, context);
    const main = shadow.querySelector(
      `[${DESIGN_LAYER_ATTRIBUTE}="${CSS.escape(tree.roots[0]!)}"]`,
    );
    if (!main) return;
    const origin = element.getBoundingClientRect();
    const box = main.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return;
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
      aria-hidden
      className="relative block h-10 w-14 shrink-0 overflow-hidden rounded-sm border border-border bg-background"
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
