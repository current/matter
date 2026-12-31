import "../../../index.css";
import "../../../../../../matter/design.css";
import "../../../../../../matter/design-editor.css";

import type { CanvasWork } from "@t3tools/contracts/matterDesign/canvasLibrary";
import { describe, expect, it, vi } from "vite-plus/test";

const native = vi.hoisted(() => ({
  canvas: {
    editLayers: vi.fn(),
    layout: vi.fn(),
    restoreFrames: vi.fn(),
    get: vi.fn(),
    getAsset: vi.fn(),
    setChatSelection: vi.fn(),
    fontCatalog: vi.fn(),
  },
  contextMenu: { show: vi.fn() },
  dialogs: { confirm: vi.fn() },
}));
vi.mock("~/localApi", () => ({ ensureLocalApi: () => native, readLocalApi: () => native }));

import { useCanvasEditorStore } from "../canvasStores";
import { flushCanvasCameras } from "../editor/canvasCamera";
import {
  at,
  element,
  frameOf,
  mountCanvas,
  resetCanvasStores,
  select,
  serveCanvas,
  text,
  workOf,
} from "../editor/canvasEditorTestHarness";

/** A main button, and an instance of it inside a footer, with a note beside the footer. */
const work = (): CanvasWork => ({
  ...workOf([
    frameOf(
      "f1",
      [
        element("btn", "position:absolute;left:20px;top:20px;padding:8px", ["btnText"], "div", {
          "data-name": "Button",
        }),
        text("btnText", "OK"),
        element("footer", "position:absolute;left:20px;top:120px;padding:12px", ["inst"], "div", {
          "data-name": "Footer",
        }),
        element("inst", "padding:8px", ["instLabel"], "div", {
          "data-name": "Button",
          "data-instance-of": "c1",
        }),
        element("instLabel", "display:block", ["instText"], "span"),
        text("instText", "Go"),
        element(
          "note",
          "position:absolute;left:200px;top:120px;width:40px;height:20px",
          [],
          "div",
          {
            "data-name": "Note",
          },
        ),
      ],
      ["btn", "footer", "note"],
    ),
  ]),
  components: [
    { id: "c1", name: "Button", pageId: "page1", frameId: "f1", layerId: "btn", createdAt: at(0) },
  ],
});

const shownLabel = (root: HTMLElement) => {
  const label = root.querySelector<HTMLElement>("[data-canvas-component-label]");
  return label && getComputedStyle(label).display !== "none" ? label : null;
};
const hoverChip = (root: HTMLElement, name: string) =>
  [...root.querySelectorAll<HTMLElement>(".absolute.flex")].find((chip) =>
    chip.textContent?.startsWith(name),
  ) ?? null;

describe("component labels on the canvas", () => {
  it("shows one label at a time over a selected instance", async () => {
    resetCanvasStores();
    native.canvas.fontCatalog.mockResolvedValue({ families: [], available: true });
    serveCanvas(native, work());
    const { root, screen } = await mountCanvas(work());
    try {
      select([{ kind: "layer", frameId: "f1", layerId: "inst" }]);
      await vi.waitFor(() => expect(shownLabel(root)?.textContent).toContain("Button"));

      // A hovered ancestor would stack its name on the component's: it shows no label.
      useCanvasEditorStore
        .getState()
        .setPanelHover({ kind: "layer", frameId: "f1", layerId: "footer" });
      await vi.waitFor(() =>
        expect(root.querySelector("[data-canvas-hover-outline]")).toBeTruthy(),
      );
      expect(hoverChip(root, "Footer")).toBeNull();
      expect(shownLabel(root)).toBeTruthy();

      // Another layer's hover label shows, and the component's name steps aside for it.
      useCanvasEditorStore
        .getState()
        .setPanelHover({ kind: "layer", frameId: "f1", layerId: "note" });
      await vi.waitFor(() => expect(hoverChip(root, "Note")).toBeTruthy());
      expect(shownLabel(root)).toBeNull();

      useCanvasEditorStore.getState().setPanelHover(null);
      await vi.waitFor(() => expect(shownLabel(root)).toBeTruthy());
    } finally {
      useCanvasEditorStore.getState().setPanelHover(null);
      select([]);
      flushCanvasCameras();
      await screen.unmount();
    }
  });

  it("puts the size badge of a layer inside an instance below the instance's ring", async () => {
    resetCanvasStores();
    native.canvas.fontCatalog.mockResolvedValue({ families: [], available: true });
    serveCanvas(native, work());
    const { root, screen } = await mountCanvas(work());
    const ring = () => root.querySelector<HTMLElement>("[data-canvas-component-outline]");
    const badge = () =>
      root.querySelector<HTMLElement>("[data-canvas-selection-group] [data-canvas-chip-meta]")
        ?.parentElement ?? null;
    try {
      select([{ kind: "layer", frameId: "f1", layerId: "instLabel" }]);
      await vi.waitFor(() => expect(ring()).toBeTruthy());
      await vi.waitFor(() =>
        expect(badge()!.getBoundingClientRect().top).toBeGreaterThan(
          ring()!.getBoundingClientRect().bottom,
        ),
      );
      // The instance's name keeps 4px clear of its ring.
      const label = shownLabel(root)!.getBoundingClientRect();
      expect(ring()!.getBoundingClientRect().top - label.bottom).toBeCloseTo(4, 0);
    } finally {
      select([]);
      flushCanvasCameras();
      await screen.unmount();
    }
  });
});
