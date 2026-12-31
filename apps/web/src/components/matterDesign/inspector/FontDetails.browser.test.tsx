import "../../../index.css";

import type { CanvasAsset, CanvasWork } from "@t3tools/contracts/matterDesign/canvasLibrary";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

const native = vi.hoisted(() => ({
  canvas: {
    editLayers: vi.fn(),
    layout: vi.fn(),
    restoreFrames: vi.fn(),
    get: vi.fn(),
    getAsset: vi.fn(),
    setChatSelection: vi.fn(),
    fontCatalog: vi.fn(),
    addFont: vi.fn(),
    importImage: vi.fn(),
  },
  contextMenu: { show: vi.fn() },
  dialogs: { confirm: vi.fn() },
}));
vi.mock("~/localApi", () => ({ ensureLocalApi: () => native, readLocalApi: () => native }));

import {
  element,
  frameOf,
  mountCanvas,
  resetCanvasStores,
  select,
  serveCanvas,
  text,
  workOf,
} from "../editor/canvasEditorTestHarness";

const FONT: CanvasAsset = {
  id: "font_flex",
  name: "Google Sans Flex",
  mimeType: "font/woff2",
  sizeBytes: 1,
  sha256: "a".repeat(64),
  font: {
    family: "Google Sans Flex",
    weight: "100 900",
    style: "normal",
    // As the server records them on install: Chromium can't decode WOFF2 tables itself.
    features: ["kern", "liga", "ss01", "ss02", "tnum", "zero"],
    axes: [
      { tag: "opsz", name: "Optical Size", min: 6, default: 18, max: 144 },
      { tag: "wdth", name: "Width", min: 25, default: 100, max: 151 },
      { tag: "wght", name: "Weight", min: 1, default: 400, max: 1000 },
      { tag: "GRAD", name: "Grade", min: 0, default: 0, max: 100 },
    ],
  },
};

const frame = frameOf(
  "f1",
  [
    element("title", "font-family:'Google Sans Flex';font-size:32px;margin:0", ["titleText"], "h1"),
    text("titleText", "Title"),
    element("label", "font-family:Georgia;font-size:16px;margin:0", ["labelText"], "p"),
    text("labelText", "Hello"),
  ],
  ["title", "label"],
);
const layer = (id: string) => ({ kind: "layer" as const, frameId: "f1", layerId: id });

function savedStyle(server: ReturnType<typeof serveCanvas>, id: string) {
  const node = server.frame("f1").layers.nodes.find((item) => item.id === id);
  const style = node?.type === "element" ? (node.attributes.style ?? "") : "";
  return Object.fromEntries(
    style
      .split(";")
      .filter(Boolean)
      .map((item) => [
        item.slice(0, item.indexOf(":")).trim(),
        item.slice(item.indexOf(":") + 1).trim(),
      ]),
  );
}

type LocalFontWindow = Window & { queryLocalFonts?: () => Promise<unknown[]> };

async function mount(work: CanvasWork) {
  await page.viewport(1200, 900);
  resetCanvasStores();
  localStorage.clear();
  for (const mock of Object.values(native.canvas)) mock.mockReset();
  native.canvas.fontCatalog.mockResolvedValue({ families: [], available: true });
  native.canvas.getAsset.mockRejectedValue(new Error("no assets"));
  const server = serveCanvas(native, work);
  const mounted = await mountCanvas(work, { inspector: true });
  return {
    server,
    ...mounted,
    [Symbol.asyncDispose]: async () => {
      select([]);
      delete (window as LocalFontWindow).queryLocalFonts;
      await mounted.screen.unmount();
    },
  };
}

describe("font details", () => {
  it("toggles the common OpenType features when the font file can't be read", async () => {
    await using canvas = await mount(workOf([frame]));
    const { server, layer: rendered } = canvas;
    select([layer("label")]);
    await page.getByRole("button", { name: "OpenType features" }).click();
    // Georgia is not a canvas font: the common features show, and there are no axes.
    await expect.element(page.getByRole("checkbox", { name: "Slashed zero" })).toBeVisible();
    expect(document.querySelector('[aria-label="Stylistic set 2"]')).toBeNull();
    expect(page.getByRole("button", { name: "Variable axes" }).query()).toBeNull();
    await expect
      .element(page.getByRole("checkbox", { name: "Kerning", exact: true }))
      .toBeChecked();

    await page.getByRole("checkbox", { name: "Tabular figures" }).click();
    await vi.waitFor(() =>
      expect(savedStyle(server, "label")["font-feature-settings"]).toBe('"tnum"'),
    );
    await page.getByRole("checkbox", { name: "Kerning", exact: true }).click();
    await vi.waitFor(() =>
      expect(savedStyle(server, "label")["font-feature-settings"]).toBe('"tnum", "kern" 0'),
    );
    await vi.waitFor(() =>
      expect(getComputedStyle(rendered("label")!).fontFeatureSettings).toBe('"kern" 0, "tnum"'),
    );
    await page.getByRole("checkbox", { name: "Tabular figures" }).click();
    await page.getByRole("checkbox", { name: "Kerning", exact: true }).click();
    await vi.waitFor(() =>
      expect(savedStyle(server, "label")["font-feature-settings"]).toBeUndefined(),
    );
  });

  it("reads a canvas font's features and axes, and writes axes as variation settings", async () => {
    await using canvas = await mount({ ...workOf([frame]), assets: [FONT] });
    const { server } = canvas;
    select([layer("title")]);
    // The file's own axes, beyond weight (which stays font-weight).
    const width = page.getByRole("textbox", { name: "Width axis", exact: true });
    await expect.element(width).toHaveValue("100");
    await expect
      .element(page.getByRole("textbox", { name: "Optical size axis", exact: true }))
      .toHaveValue("Auto");
    await expect
      .element(page.getByRole("textbox", { name: "Grade axis", exact: true }))
      .toBeVisible();
    expect(page.getByRole("textbox", { name: "Weight axis", exact: true }).query()).toBeNull();

    await width.fill("75");
    width.element().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await vi.waitFor(() =>
      expect(savedStyle(server, "title")["font-variation-settings"]).toBe('"wdth" 75'),
    );
    // Out-of-range input is clamped to the axis.
    await width.fill("10");
    width.element().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await vi.waitFor(() =>
      expect(savedStyle(server, "title")["font-variation-settings"]).toBe('"wdth" 25'),
    );
    // Back to the default removes the declaration.
    await width.fill("100");
    width.element().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await vi.waitFor(() =>
      expect(savedStyle(server, "title")["font-variation-settings"]).toBeUndefined(),
    );

    await page.getByRole("button", { name: "OpenType features" }).click();
    await expect.element(page.getByRole("checkbox", { name: "Stylistic set 2" })).toBeVisible();
    await expect.element(page.getByText("Set 2", { exact: true })).toBeVisible();
    // Only what the file has: no small caps here.
    expect(page.getByRole("checkbox", { name: "Small capitals" }).query()).toBeNull();
  });

  it("previews each family in its own face, falling back to the interface font", async () => {
    await using _canvas = await mount({ ...workOf([frame]), assets: [FONT] });
    select([layer("label")]);
    await page.getByRole("combobox", { name: "Font family" }).click();
    const face = (name: RegExp) =>
      page.getByRole("option", { name }).element().querySelector<HTMLElement>("span[style]")?.style
        .fontFamily;
    await expect.element(page.getByRole("option", { name: /^Google Sans Flex/ })).toBeVisible();
    expect(face(/^Google Sans Flex/)).toContain("Google Sans Flex");
    expect(face(/^ui-rounded/)).toBe("ui-rounded, var(--font-sans)");
  });

  it("lists this computer's fonts once the picker opens, and uses one by name", async () => {
    const queryLocalFonts = vi.fn(async () => [
      { family: "Avenir Next", style: "Regular", blob: async () => new Blob() },
      { family: "Avenir Next", style: "Bold", blob: async () => new Blob() },
      { family: "Menlo", style: "Regular", blob: async () => new Blob() },
    ]);
    (window as LocalFontWindow).queryLocalFonts = queryLocalFonts;
    await using canvas = await mount(workOf([frame]));
    const { server } = canvas;
    select([layer("label")]);
    expect(queryLocalFonts).not.toHaveBeenCalled();
    await page.getByRole("combobox", { name: "Font family" }).click();
    await expect.element(page.getByRole("option", { name: /^Avenir Next/ })).toBeVisible();
    await expect.element(page.getByText(/^On this (?:Mac|computer)$/)).toBeVisible();
    expect(
      [...document.querySelectorAll('[role="option"]')].filter(
        (option) => option.textContent === "Avenir Next",
      ),
    ).toHaveLength(1);
    await page.getByRole("option", { name: /^Menlo/ }).click();
    await vi.waitFor(() =>
      expect(savedStyle(server, "label")["font-family"]).toBe('"Menlo", sans-serif'),
    );
    expect(native.canvas.addFont).not.toHaveBeenCalled();
    expect(queryLocalFonts).toHaveBeenCalledTimes(1);
  });
});
