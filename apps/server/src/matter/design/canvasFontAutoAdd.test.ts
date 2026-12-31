// oxlint-disable effecttsgo/node-builtin-import -- Temporary state directories.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type {
  CanvasAssetUpload,
  CanvasFontCatalog,
} from "@t3tools/contracts/matterDesign/canvasLibrary";
import { afterEach, beforeEach, expect, it } from "vite-plus/test";

import { declaredFontFamilies } from "@t3tools/shared/matterDesign/designCanvasFonts";

import { addDeclaredFonts } from "./canvasFontAutoAdd.ts";
import type { makeCanvasFontService } from "./canvasFonts.ts";
import { makeCanvasLibraryStore } from "./canvasLibraryStore.ts";
import { setDesignCanvasEnabled } from "./designCanvasAccess.ts";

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

const family = (name: string) => ({
  family: name,
  category: "Sans Serif",
  weights: [400, 700],
  italic: false,
  variable: false,
});
const woff2 = (name: string, weight: number): CanvasAssetUpload => {
  const bytes = Buffer.concat([Buffer.from("wOF2"), Buffer.alloc(60, weight)]);
  return {
    id: `${name.toLowerCase().replaceAll(" ", "-")}-${weight}`,
    name,
    mimeType: "font/woff2",
    sizeBytes: bytes.length,
    data: bytes.toString("base64"),
    font: { family: name, weight: String(weight), style: "normal" },
  };
};

function fakeFonts(catalog: CanvasFontCatalog) {
  const downloads: string[] = [];
  const service = {
    catalog: async () => catalog,
    download: async (name: string) => {
      downloads.push(name);
      return [woff2(name, 400), woff2(name, 700)];
    },
  } as unknown as ReturnType<typeof makeCanvasFontService>;
  return { service, downloads };
}

async function workStore() {
  const directory = await NodeFSP.mkdtemp(
    NodePath.join(NodeOS.tmpdir(), "matter-design-autofont-"),
  );
  directories.push(directory);
  const store = makeCanvasLibraryStore(directory);
  const work = await store.create({ id: "work", title: "Work", folderId: null, projectId: null });
  return { store, work };
}

it("reads the first family of each stack, leaving generic and system families out", () => {
  expect(
    declaredFontFamilies([
      "font-family:'Inter Tight',system-ui,sans-serif;color:red",
      'font-family:"Fraunces", Georgia, serif',
      "font-family:Georgia,serif",
      "font-family:system-ui",
      "font:600 14px/20px 'Space Grotesk',sans-serif",
      "font-family:inter tight",
      "font-family:Canvas-abc",
    ]),
  ).toEqual(["Inter Tight", "Fraunces", "Space Grotesk"]);
});

it("adds a Google Fonts family the first time a style names it, once", async () => {
  const { store, work } = await workStore();
  const { service, downloads } = fakeFonts({
    families: [family("Inter Tight"), family("Fraunces")],
    available: true,
  });
  const first = await addDeclaredFonts({
    store,
    fonts: service,
    work,
    styles: ["font-family:'Inter Tight',sans-serif", "font-family:Söhne,sans-serif"],
  });
  expect(first.added).toEqual(["Inter Tight"]);
  expect(first.missing).toEqual([
    { family: "Söhne", reason: expect.stringContaining("not a Google Fonts family") },
  ]);
  const updated = await store.get("work");
  expect(updated.assets?.map((asset) => asset.font?.family)).toEqual([
    "Inter Tight",
    "Inter Tight",
  ]);
  const again = await addDeclaredFonts({
    store,
    fonts: service,
    work: updated,
    styles: ["font-family:'inter tight'"],
  });
  expect(again).toEqual({ added: [], missing: [] });
  expect(downloads).toEqual(["Inter Tight"]);
});

it("offline, text keeps its fallback and the reason is listed", async () => {
  const { store, work } = await workStore();
  const { service, downloads } = fakeFonts({ families: [], available: false });
  const result = await addDeclaredFonts({
    store,
    fonts: service,
    work,
    styles: ["font-family:Fraunces,serif"],
  });
  expect(result).toEqual({
    added: [],
    missing: [{ family: "Fraunces", reason: "the Google Fonts catalog is offline" }],
  });
  expect(downloads).toEqual([]);
});
