import type { UploadChatAttachment } from "@t3tools/contracts";
import { PROVIDER_SEND_TURN_MAX_IMAGE_BYTES } from "@t3tools/contracts";

import type { CanvasSelectionItem } from "../canvasStores";
import type { CanvasEditorApi } from "../editor/CanvasEditorContext";
import { renderCanvasSelectionImage } from "../editor/canvasSelectionExport";

const dataUrlOf = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("Could not read the image."));
    reader.readAsDataURL(blob);
  });

/**
 * The target as an image attachment, rendered by the canvas's own exporter: PNG, or JPEG when
 * the PNG is over the per-image limit. Null when it cannot be rendered.
 */
export async function canvasHandoffImage(
  editor: CanvasEditorApi,
  item: CanvasSelectionItem,
  name: string,
): Promise<UploadChatAttachment | null> {
  for (const format of ["png", "jpg"] as const) {
    const blob = await renderCanvasSelectionImage(editor, item, format);
    if (!blob) return null;
    if (blob.size > PROVIDER_SEND_TURN_MAX_IMAGE_BYTES) continue;
    return {
      type: "image",
      name: `${name.replace(/[\\/:*?"<>|]+/g, " ").trim() || "design"}.${format}`,
      mimeType: blob.type || (format === "png" ? "image/png" : "image/jpeg"),
      sizeBytes: blob.size,
      dataUrl: await dataUrlOf(blob),
    };
  }
  return null;
}
