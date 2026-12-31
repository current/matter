import "../../../index.css";
import "../../../../../../matter/design.css";
import "../../../../../../matter/design-editor.css";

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
  },
  contextMenu: { show: vi.fn() },
  dialogs: { confirm: vi.fn() },
}));
vi.mock("~/localApi", () => ({ ensureLocalApi: () => native, readLocalApi: () => native }));

import type { DesignLayoutGrid } from "@t3tools/contracts/matterDesign/designCanvas";
import { flushCanvasCameras } from "./canvasCamera";
import {
  element,
  frameOf,
  mountCanvas,
  mounted,
  nextFrame,
  pointer,
  resetCanvasStores,
  select,
  serveCanvas,
  viewportPoint,
  workOf,
} from "./canvasEditorTestHarness";
import { useCanvasPixelGrid } from "./canvasPixelGrid";

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
const mod = { metaKey: isMac, ctrlKey: !isMac };
const key = (root: HTMLElement, init: KeyboardEventInit) =>
  root.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
const shiftG = { key: "G", code: "KeyG", shiftKey: true };

// 400 wide: four 80px columns, 16px gutters and margins, edges at 16, 96, 112, 192, 208, 288,
// 304 and 384.
const grid: DesignLayoutGrid = {
  columns: { count: 4, gutter: 16, margin: 16 },
  visible: true,
};
const badge = element(
  "badge",
  "position:absolute;left:250px;top:20px;width:40px;height:40px;background:#f00",
);
const frame = (layoutGrid?: DesignLayoutGrid) =>
  frameOf("f1", [badge], ["badge"], layoutGrid ? { layoutGrid } : {});
const bands = (root: HTMLElement) =>
  root.querySelectorAll('[data-canvas-layout-grid="f1"] > div').length;

describe("layout grids", () => {
  const setup = (): Disposable => {
    resetCanvasStores();
    for (const mock of Object.values(native.canvas)) mock.mockReset();
    return {
      [Symbol.dispose]() {
        flushCanvasCameras();
        vi.restoreAllMocks();
      },
    };
  };

  it("⇧G adds the default grid to the selection's frame, hides it again, and undoes", async () => {
    using _canvas = setup();
    const server = serveCanvas(native, workOf([frame()]));
    const { screen, root } = await mountCanvas(workOf([frame()]));
    try {
      root.focus();
      select([{ kind: "layer", frameId: "f1", layerId: "badge" }]);
      await nextFrame();
      expect(bands(root)).toBe(0);
      key(root, shiftG);
      await vi.waitFor(() =>
        expect(server.frame("f1").layoutGrid).toEqual({
          columns: { count: 4, gutter: 16, margin: 16 },
          visible: true,
        }),
      );
      await vi.waitFor(() => expect(bands(root)).toBe(4));
      key(root, shiftG);
      await vi.waitFor(() => expect(server.frame("f1").layoutGrid?.visible).toBe(false));
      await vi.waitFor(() => expect(bands(root)).toBe(0));
      key(root, { key: "z", code: "KeyZ", ...mod });
      await vi.waitFor(() => expect(server.frame("f1").layoutGrid?.visible).toBe(true));
      key(root, { key: "z", code: "KeyZ", ...mod });
      await vi.waitFor(() => expect(server.frame("f1")).not.toHaveProperty("layoutGrid"));
    } finally {
      await screen.unmount();
    }
  });

  it("snaps a dragged layer's edge to a shown grid's column edge", async () => {
    using _canvas = setup();
    for (const [layoutGrid, left] of [
      [grid, "264px"],
      [{ ...grid, visible: false }, "262px"],
    ] as const) {
      native.canvas.editLayers.mockReset();
      serveCanvas(native, workOf([frame(layoutGrid)]));
      const { screen, root, layer } = await mountCanvas(workOf([frame(layoutGrid)]));
      try {
        select([{ kind: "layer", frameId: "f1", layerId: "badge" }]);
        await nextFrame();
        const start = viewportPoint(root, 270, 40);
        pointer(layer("badge")!, "pointerdown", start.x, start.y);
        await nextFrame();
        // 12px right puts the badge's right side at 302, 2 short of the column edge at 304.
        for (const dx of [5, 12]) {
          pointer(layer("badge")!, "pointermove", start.x + dx, start.y);
          await nextFrame();
        }
        expect(layer("badge")!.style.left).toBe(left);
        pointer(layer("badge")!, "pointerup", start.x + 12, start.y);
        await vi.waitFor(() => expect(native.canvas.editLayers).toHaveBeenCalledTimes(1));
        expect(native.canvas.editLayers.mock.calls[0]![0].edit.operations[0].styles).toEqual({
          left,
          top: "20px",
        });
      } finally {
        await screen.unmount();
      }
    }
  });

  it("adds, edits, hides and removes a frame's grid from the inspector", async () => {
    using _canvas = setup();
    const server = serveCanvas(native, workOf([frame()]));
    const { screen, root } = await mountCanvas(workOf([frame()]), { inspector: true });
    try {
      select([{ kind: "frame", frameId: "f1" }]);
      await page.getByRole("button", { name: "Add Layout grid" }).click();
      await vi.waitFor(() => expect(server.frame("f1").layoutGrid?.columns?.count).toBe(4));
      const count = page.getByRole("textbox", { name: "Columns", exact: true });
      await count.fill("2");
      count.element().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      await vi.waitFor(() => expect(server.frame("f1").layoutGrid?.columns?.count).toBe(2));
      await vi.waitFor(() => expect(bands(root)).toBe(2));
      await page.getByRole("button", { name: "Add Rows" }).click();
      await vi.waitFor(() => expect(server.frame("f1").layoutGrid?.rows).toBeDefined());
      await page.getByRole("button", { name: "Hide layout grid" }).click();
      await vi.waitFor(() => expect(server.frame("f1").layoutGrid?.visible).toBe(false));
      await vi.waitFor(() => expect(bands(root)).toBe(0));
      await page.getByRole("button", { name: "Remove layout grid" }).click();
      await vi.waitFor(() => expect(server.frame("f1")).not.toHaveProperty("layoutGrid"));
    } finally {
      await screen.unmount();
    }
  });

  it("draws the pixel grid only from 800%, unless it is turned off", async () => {
    using _canvas = setup();
    serveCanvas(native, workOf([frame()]));
    const { screen, root } = await mountCanvas(workOf([frame()]));
    try {
      const pixels = () => root.querySelector<HTMLElement>("[data-canvas-pixel-grid]");
      expect(pixels()?.hidden).toBe(true);
      mounted.editor!.setViewport({ x: 0, y: 0, zoom: 8 });
      await vi.waitFor(() => expect(pixels()?.hidden).toBe(false));
      useCanvasPixelGrid.getState().toggle();
      await vi.waitFor(() => expect(pixels()).toBeNull());
      expect(localStorage.getItem("mattr:design:pixel-grid:v1")).toBe("off");
      useCanvasPixelGrid.getState().toggle();
      await vi.waitFor(() => expect(pixels()?.hidden).toBe(false));
    } finally {
      await screen.unmount();
    }
  });
});
