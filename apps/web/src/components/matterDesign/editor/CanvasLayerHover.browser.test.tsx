import "../../../index.css";
import "../../../../../../matter/design.css";
import "../../../../../../matter/design-editor.css";

import { describe, expect, it, vi } from "vite-plus/test";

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
// Counts each layers panel row's renders, by its row key.
const rowRenders = vi.hoisted(() => new Map<string, number>());
vi.mock("../ui/TreeRow", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../ui/TreeRow")>();
  const { createElement } = await import("react");
  return {
    ...actual,
    TreeRow: (props: Parameters<typeof actual.TreeRow>[0]) => {
      const key = (props as { "data-layer-row"?: string })["data-layer-row"];
      if (key) rowRenders.set(key, (rowRenders.get(key) ?? 0) + 1);
      return createElement(actual.TreeRow, props);
    },
  };
});

import { useCanvasEditorStore } from "../canvasStores";
import { flushCanvasCameras } from "./canvasCamera";
import {
  element,
  frameOf,
  mountCanvas,
  mounted,
  nextFrame,
  pointer,
  resetCanvasStores,
  serveCanvas,
  viewportPoint,
  workOf,
} from "./canvasEditorTestHarness";

const f1 = frameOf(
  "f1",
  [
    element("card", "position:absolute;left:20px;top:20px;width:200px;height:100px"),
    element("badge", "position:absolute;left:250px;top:20px;width:40px;height:40px"),
    element("note", "position:absolute;left:20px;top:200px;width:80px;height:20px"),
  ],
  ["card", "badge", "note"],
);
const work = () => workOf([f1]);
const row = (key: string) => document.querySelector<HTMLElement>(`[data-layer-row="${key}"]`);
const hoveredRows = () =>
  [...document.querySelectorAll<HTMLElement>("[data-layer-row][data-hovered]")].map(
    (item) => item.dataset.layerRow,
  );
/** Row renders since `before`, by key, leaving out rows that did not render. */
const rendersSince = (before: Map<string, number>) =>
  Object.fromEntries(
    [...rowRenders].flatMap(([key, count]) => {
      const added = count - (before.get(key) ?? 0);
      return added > 0 ? [[key, added]] : [];
    }),
  );

describe("layers panel hover from the canvas", () => {
  const setup = (): Disposable => {
    resetCanvasStores();
    rowRenders.clear();
    for (const mock of Object.values(native.canvas)) mock.mockReset();
    return {
      [Symbol.dispose]() {
        flushCanvasCameras();
      },
    };
  };

  it("marks the hovered layer's row, rendering only the rows that change", async () => {
    using _canvas = setup();
    serveCanvas(native, work());
    const { screen, root } = await mountCanvas(work(), { layers: true });
    try {
      // The frame row's chevron opens it (nothing is selected).
      await vi.waitFor(() => expect(row("frame:f1")).toBeTruthy());
      row("frame:f1")!.querySelector("button")!.click();
      await vi.waitFor(() => expect(row("layer:f1:card")).toBeTruthy());
      await nextFrame();
      expect(hoveredRows()).toEqual([]);

      const move = async (x: number, y: number) => {
        const point = viewportPoint(root, x, y);
        pointer(root, "pointermove", point.x, point.y, { buttons: 0 });
        await nextFrame();
        await nextFrame();
      };
      let before = new Map(rowRenders);
      await move(60, 60);
      await vi.waitFor(() => expect(hoveredRows()).toEqual(["layer:f1:card"]));
      // The row takes the sidebar's hover fill, as a pointer over it would.
      expect(row("layer:f1:card")!.className).toContain("bg-accent/60");
      expect(rendersSince(before)).toEqual({ "layer:f1:card": 1 });

      before = new Map(rowRenders);
      await move(270, 40);
      await vi.waitFor(() => expect(hoveredRows()).toEqual(["layer:f1:badge"]));
      // The row that lost the hover and the one that took it; no other row, nor the panel.
      expect(rendersSince(before)).toEqual({ "layer:f1:card": 1, "layer:f1:badge": 1 });

      // Moving within the same layer renders nothing.
      before = new Map(rowRenders);
      await move(275, 45);
      expect(rendersSince(before)).toEqual({});

      // Leaving the canvas clears it.
      // (React's pointer leave comes from a pointerout to an element outside it.)
      root.dispatchEvent(
        new PointerEvent("pointerout", { bubbles: true, relatedTarget: document.body }),
      );
      await vi.waitFor(() => expect(hoveredRows()).toEqual([]));
      expect(useCanvasEditorStore.getState().canvasHover).toBeNull();
    } finally {
      await screen.unmount();
    }
  });
});

describe("layers panel rows on a long page", () => {
  // f1 paints first, so it lists last: 30 frames in front of it push its rows below the fold.
  const deep = frameOf(
    "f1",
    [
      element("outer", "position:absolute;left:0;top:0;width:200px;height:200px", [
        "inner",
        "side",
      ]),
      element("inner", "width:100px;height:100px", ["leaf"]),
      element("leaf", "width:50px;height:50px"),
      element("side", "width:60px;height:60px"),
    ],
    ["outer"],
  );
  const long = () =>
    workOf([
      deep,
      ...Array.from({ length: 30 }, (_, at) =>
        frameOf(
          `g${at}`,
          [element(`g${at}a`, "position:absolute;left:0;top:0;width:10px;height:10px")],
          [`g${at}a`],
          { x: 500 * (at + 1) },
        ),
      ),
    ]);
  const select = (layerId: string) =>
    useCanvasEditorStore
      .getState()
      .setSelection("work1", "page1", [{ kind: "layer", frameId: "f1", layerId }]);
  const setup = (): Disposable => {
    resetCanvasStores();
    rowRenders.clear();
    for (const mock of Object.values(native.canvas)) mock.mockReset();
    return { [Symbol.dispose]: () => flushCanvasCameras() };
  };

  it("opens a deep layer's ancestors and scrolls its row into view", async () => {
    using _canvas = setup();
    serveCanvas(native, long());
    const { screen } = await mountCanvas(long(), { layers: true });
    try {
      await vi.waitFor(() => expect(row("frame:g29")).toBeTruthy());
      expect(row("layer:f1:leaf")).toBeNull();

      select("leaf");
      await vi.waitFor(() =>
        expect(row("layer:f1:leaf")?.getAttribute("aria-selected")).toBe("true"),
      );
      for (const key of ["frame:f1", "layer:f1:outer", "layer:f1:inner"])
        expect(row(key)?.getAttribute("aria-expanded"), key).toBe("true");
      await vi.waitFor(() => {
        const list = row("layer:f1:leaf")!.closest<HTMLElement>('[role="tree"]')!;
        const box = list.getBoundingClientRect();
        const rect = row("layer:f1:leaf")!.getBoundingClientRect();
        expect(list.scrollTop).toBeGreaterThan(0);
        expect(rect.top).toBeGreaterThanOrEqual(box.top);
        expect(rect.bottom).toBeLessThanOrEqual(box.bottom);
      });
    } finally {
      await screen.unmount();
    }
  });

  it("follows the canvas: a selection renders the canvas first and the rows after", async () => {
    using _canvas = setup();
    serveCanvas(native, long());
    const { screen } = await mountCanvas(long(), { layers: true });
    try {
      await vi.waitFor(() => expect(row("frame:g29")).toBeTruthy());
      select("side");
      // The store's update renders the editor in a microtask; the panel's deferred render is a
      // later task, so a selection on a big page never waits for its rows.
      await Promise.resolve();
      await Promise.resolve();
      expect(mounted.editor!.selection).toEqual([
        { kind: "layer", frameId: "f1", layerId: "side" },
      ]);
      expect(row("layer:f1:side")).toBeNull();
      await vi.waitFor(() =>
        expect(row("layer:f1:side")?.getAttribute("aria-selected")).toBe("true"),
      );
    } finally {
      await screen.unmount();
    }
  });

  it("renders only the rows a selection change touches", async () => {
    using _canvas = setup();
    serveCanvas(native, long());
    const { screen } = await mountCanvas(long(), { layers: true });
    try {
      select("inner");
      await vi.waitFor(() =>
        expect(row("layer:f1:inner")?.getAttribute("aria-selected")).toBe("true"),
      );
      await nextFrame();
      const before = new Map(rowRenders);
      select("side");
      await vi.waitFor(() =>
        expect(row("layer:f1:side")?.getAttribute("aria-selected")).toBe("true"),
      );
      await nextFrame();
      // The row that lost the selection and the one that took it; none of the 32 others.
      expect(Object.keys(rendersSince(before)).toSorted()).toEqual([
        "layer:f1:inner",
        "layer:f1:side",
      ]);
    } finally {
      await screen.unmount();
    }
  });
});
