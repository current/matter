import type { DesignFrame } from "@t3tools/contracts/matterDesign/designCanvas";

import type { CanvasSelectionItem } from "../canvasStores";

/** The one frame a selection is in (the frame or its layers), or null across frames. */
function selectedDesignFrameId(selection: readonly CanvasSelectionItem[]): string | null {
  const frameId = selection[0]?.frameId;
  return frameId !== undefined && selection.every((item) => item.frameId === frameId)
    ? frameId
    : null;
}

/** The selection's frame when it links to a live page, so it can be compared with the build. */
export function designCompareFrameId(editor: {
  readonly selection: readonly CanvasSelectionItem[];
  readonly frame: (frameId: string) => DesignFrame | undefined;
}) {
  const frameId = selectedDesignFrameId(editor.selection);
  return frameId !== null && editor.frame(frameId)?.liveUrl ? frameId : null;
}
