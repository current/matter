import type { CanvasFramePreview as Preview } from "@t3tools/contracts/matterDesign/canvasLibrary";
import { memo, useLayoutEffect, useRef } from "react";
import {
  renderDesignFrame,
  type DesignRenderContext,
} from "~/components/matterDesign/lib/designCanvas";

/** Without the work's assets: images render as absent, families as the browser has them. */
const PREVIEW_CONTEXT: DesignRenderContext = {
  assetUrl: () => null,
  fonts: new Map<string, string>(),
};

/**
 * A static thumbnail of a frame, through the same sanitized renderer as the canvas. Pass the
 * work's `context` (its font names and image URLs, see `useCanvasPreviewContext`) so text and
 * images match the frame on the canvas.
 */
export const CanvasFramePreview = memo(function CanvasFramePreview({
  frame,
  context = PREVIEW_CONTEXT,
}: {
  frame: Preview;
  context?: DesignRenderContext;
}) {
  const host = useRef<HTMLDivElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- renders the frame's layers into its shadow root, a DOM tree React does not own
  useLayoutEffect(() => {
    const element = host.current!;
    const shadow = element.shadowRoot ?? element.attachShadow({ mode: "open" });
    const renderer = renderDesignFrame(shadow, frame, context);
    return renderer.dispose;
  }, [context, frame]);
  return <div ref={host} inert style={{ width: frame.width, height: frame.height }} />;
});
