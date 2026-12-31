// oxlint-disable effecttsgo/node-builtin-import -- Temporary state directories.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { CanvasAssetUpload } from "@t3tools/contracts/matterDesign/canvasLibrary";
import { PreviewSnapshot } from "@t3tools/contracts/matterDesign/previewSnapshot";
import { serializeDesignLayers } from "@t3tools/shared/matterDesign/designCanvasLayers";
import * as Schema from "effect/Schema";
import { afterEach, beforeEach, expect, it } from "vite-plus/test";

import type { makeCanvasFontService } from "./canvasFonts.ts";
import { makeCanvasLibraryStore } from "./canvasLibraryStore.ts";
import { setDesignCanvasEnabled } from "./designCanvasAccess.ts";
import fixture from "./previewSnapshot.fixture.json" with { type: "json" };
import { importPreviewSnapshot } from "./previewSnapshotImport.ts";

const snapshot = Schema.decodeUnknownSync(PreviewSnapshot)(fixture);
const directories: string[] = [];
beforeEach(() => setDesignCanvasEnabled(true));
afterEach(async () => {
  setDesignCanvasEnabled(false);
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => NodeFSP.rm(directory, { recursive: true, force: true })),
  );
});

const interFont: CanvasAssetUpload = {
  id: "inter-400",
  name: "Inter",
  mimeType: "font/woff2",
  sizeBytes: 64,
  data: Buffer.concat([Buffer.from("wOF2"), Buffer.alloc(60, 4)]).toString("base64"),
  font: { family: "Inter", weight: "400", style: "normal" },
};
const fonts = {
  catalog: async () => ({
    available: true,
    families: [
      { family: "Inter", category: "Sans Serif", weights: [400], italic: false, variable: false },
    ],
  }),
  download: async () => [interFont],
} as unknown as ReturnType<typeof makeCanvasFontService>;

async function workWithFrame() {
  const directory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "matter-snapshot-"));
  directories.push(directory);
  const store = makeCanvasLibraryStore(directory);
  await store.create({ id: "work", title: "Work", folderId: null, projectId: null });
  await store.putFrame({
    workId: "work",
    pageId: "page-main",
    frame: {
      id: "first",
      title: "First",
      html: "<p>Hi</p>",
      width: 400,
      height: 300,
      expectedRevision: 0,
    },
  });
  return store;
}

it("imports the page as a new frame at the viewport's size, through the canvas sanitizer", async () => {
  const store = await workWithFrame();
  const result = await importPreviewSnapshot({
    store,
    fonts,
    request: { workId: "work", pageId: "page-main", frameId: "snap", snapshot },
  });
  const frame = result.work.pages[0]!.frames.find((item) => item.id === "snap")!;
  expect(frame).toMatchObject({
    title: "Pricing — Acme",
    width: 1280,
    height: 800,
    x: 480,
    y: 0,
    style: "background-color:rgb(250, 250, 250)",
  });
  expect(frame.heightMode).toBeUndefined();
  const html = serializeDesignLayers(frame.layers, false);
  expect(html).toContain("Simple &lt;pricing&gt; &amp; plans");
  expect(html).toContain("Starter");
  // Both images held the same bytes: one asset, which the frame names.
  const images = (result.work.assets ?? []).filter((asset) => asset.mimeType === "image/png");
  expect(images).toHaveLength(1);
  expect(html).toContain(`matter-asset:${images[0]!.id}`);
  expect(result.images).toBe(2);
  // Nothing that runs, loads or reaches outside survives the import.
  expect(html).not.toMatch(/<script|onclick|onfocus|onerror|expression\(|https?:\/\/(?!www\.w3)/);
  expect(result.dropped).toEqual(
    expect.arrayContaining([
      "Left out an image whose data was not a valid image within 2 MiB",
      "Left out 1 image the page did not let Matter read (cross-origin without CORS, or not loaded)",
      "Dropped inline background-color: background-color uses an unsupported CSS function",
      "Dropped onclick on <path> in an SVG: event handlers never run on the canvas",
      "Dropped <script> in an SVG: scripts never run on the canvas",
    ]),
  );
  expect(result.fonts).toEqual({
    used: ["Inter", "Material Icons"],
    added: ["Inter"],
    missing: [],
  });
  expect(result.work.assets?.some((asset) => asset.font?.family === "Inter")).toBe(true);
});

it("refuses a frame ID the page already uses", async () => {
  const store = await workWithFrame();
  await expect(
    importPreviewSnapshot({
      store,
      fonts,
      request: { workId: "work", pageId: "page-main", frameId: "first", snapshot },
    }),
  ).rejects.toThrow("Frame first already exists");
});
