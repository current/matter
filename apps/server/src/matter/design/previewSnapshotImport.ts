// oxlint-disable effecttsgo/node-builtin-import -- Content-addressed asset IDs and frame IDs.
import * as NodeCrypto from "node:crypto";
import type { CanvasAssetUpload } from "@t3tools/contracts/matterDesign/canvasLibrary";
import { DESIGN_CANVAS_MAX_FRAMES } from "@t3tools/contracts/matterDesign/designCanvas";
import type {
  CanvasImportSnapshotInput,
  CanvasImportSnapshotResult,
} from "@t3tools/contracts/matterDesign/previewSnapshot";

import { canvasImageDimensions } from "./canvasAssets.ts";
import { addDeclaredFonts, frameStyles } from "./canvasFontAutoAdd.ts";
import type { makeCanvasFontService } from "./canvasFonts.ts";
import type { makeCanvasLibraryStore } from "./canvasLibraryStore.ts";
import type { CanvasTurnCaller } from "./canvasTurnHistory.ts";
import { flattenPreviewSnapshot, SNAPSHOT_HTML_BUDGET } from "./previewSnapshotFlatten.ts";

const MAX_IMAGE_BYTES = 2_097_152;
const MAX_IMAGE_PIXELS = 40_000_000;

/**
 * "Snapshot to canvas", step three: stores the snapshot's images as work assets, puts the
 * flattened HTML as a new frame through the canvas import (the sanitizer every agent write
 * takes), and adds the Google Fonts families the page names. The frame takes the viewport's
 * size and goes right of the page's frames.
 */
export async function importPreviewSnapshot(input: {
  readonly store: ReturnType<typeof makeCanvasLibraryStore>;
  readonly fonts: ReturnType<typeof makeCanvasFontService>;
  readonly request: CanvasImportSnapshotInput;
  readonly authorize?: (() => Promise<void>) | undefined;
  readonly caller?: CanvasTurnCaller | undefined;
}): Promise<CanvasImportSnapshotResult> {
  const { store, request } = input;
  const { snapshot } = request;
  const before = await store.get(request.workId);
  const page = before.pages.find((item) => item.id === request.pageId);
  if (!page) throw new Error("Canvas page not found.");
  if (page.frames.length >= DESIGN_CANVAS_MAX_FRAMES)
    throw new Error(
      `This page already has ${DESIGN_CANVAS_MAX_FRAMES} frames; snapshot into another page.`,
    );
  const frameId = request.frameId ?? `snapshot-${NodeCrypto.randomUUID().slice(0, 13)}`;
  if (page.frames.some((frame) => frame.id === frameId))
    throw new Error(`Frame ${frameId} already exists; snapshot into a new frame ID.`);

  // Images the bytes back up (type, size and pixels), each stored once by its content.
  const dropped: string[] = [];
  const uploads = new Map<string, CanvasAssetUpload>();
  const assetIds = new Map<string, string>();
  let host = "Snapshot";
  try {
    host = new URL(snapshot.url).host || host;
  } catch {
    // The page's own name is only a label.
  }
  for (const image of snapshot.images) {
    const bytes = Buffer.from(image.data, "base64");
    const dimensions = canvasImageDimensions(image.mimeType, bytes);
    if (
      bytes.length === 0 ||
      bytes.length > MAX_IMAGE_BYTES ||
      !dimensions ||
      dimensions.width * dimensions.height > MAX_IMAGE_PIXELS
    ) {
      dropped.push("Left out an image whose data was not a valid image within 2 MiB");
      continue;
    }
    const hash = NodeCrypto.createHash("sha256").update(bytes).digest("hex");
    const id = `snapshot-${hash.slice(0, 24)}`;
    assetIds.set(image.id, id);
    if (!uploads.has(id) && !(before.assets ?? []).some((asset) => asset.id === id))
      uploads.set(id, {
        id,
        name: `${host} image`.slice(0, 120),
        mimeType: image.mimeType,
        sizeBytes: bytes.length,
        data: image.data,
        ...dimensions,
      });
  }

  // A page heavier than the canvas's frame limit is cut down further until it fits.
  let budget = SNAPSHOT_HTML_BUDGET;
  for (let attempt = 0; ; attempt++) {
    const flat = flattenPreviewSnapshot(snapshot, { assetIds, maxBytes: budget });
    const used = new Set(flat.imageIds);
    const needed = [...uploads.values()].filter((upload) =>
      [...assetIds].some(([snapshotId, assetId]) => assetId === upload.id && used.has(snapshotId)),
    );
    try {
      if (needed.length > 0) await store.putAssets(request.workId, needed, input.authorize);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (/storage limit|at most \d+ assets/.test(message))
        throw new Error(
          `The page's images do not fit in this canvas (${message}) Snapshot into a new canvas, or scroll to a part with fewer images.`,
          { cause: error },
        );
      throw error;
    }
    try {
      const put = await store.putFrame(
        {
          workId: request.workId,
          pageId: request.pageId,
          frame: {
            id: frameId,
            title: request.title ?? flat.title,
            html: flat.html,
            ...(flat.frameStyle ? { style: flat.frameStyle } : {}),
            width: flat.width,
            height: flat.height,
            heightMode: "fixed",
            expectedRevision: 0,
          },
        },
        input.authorize,
        input.caller,
      );
      const fonts = await addDeclaredFonts({
        store,
        fonts: input.fonts,
        work: put.work,
        styles: frameStyles(put.frame, "all", true),
        authorize: input.authorize,
      });
      const work = fonts.added.length > 0 ? await store.get(request.workId) : put.work;
      return {
        work,
        pageId: request.pageId,
        frameId: put.frame.id,
        dropped: [...dropped, ...flat.dropped, ...put.dropped].slice(0, 100),
        fonts: { used: flat.fonts, added: fonts.added, missing: fonts.missing },
        images: flat.imageIds.length,
        truncated: flat.truncated || attempt > 0,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (attempt < 2 && /exceeds|nesting/i.test(message)) {
        budget = Math.floor(budget * 0.6);
        continue;
      }
      throw error;
    }
  }
}
