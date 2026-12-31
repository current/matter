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

import type { DesignLayer } from "@t3tools/contracts/matterDesign/designCanvas";
import { useCanvasEditorStore } from "../canvasStores";
import { flushCanvasCameras } from "./canvasCamera";
import {
  frameOf,
  mountCanvas,
  mounted,
  pointer,
  resetCanvasStores,
  selection,
  serveCanvas,
  viewportPoint,
  workOf,
} from "./canvasEditorTestHarness";
import { parsePathData } from "./canvasPenTool";

type LayerElement = Extract<DesignLayer, { type: "element" }>;

const key = (root: HTMLElement, init: KeyboardEventInit) =>
  root.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));

/** A press and release at a viewport point, optionally dragged through `path` first. */
function press(
  root: HTMLElement,
  target: Element,
  at: [number, number],
  path: [number, number][] = [],
  init: PointerEventInit = {},
) {
  const start = viewportPoint(root, ...at);
  pointer(target, "pointerdown", start.x, start.y, init);
  let end = start;
  for (const step of path) {
    end = viewportPoint(root, ...step);
    pointer(target, "pointermove", end.x, end.y, init);
  }
  pointer(target, "pointerup", end.x, end.y, init);
}

const nodesOf = (work: ReturnType<typeof workOf>) => work.pages[0]!.frames[0]!.layers.nodes;
const tagged = (work: ReturnType<typeof workOf>, tag: string) =>
  nodesOf(work).find((node): node is LayerElement => node.type === "element" && node.tag === tag);

describe("the pen tool", () => {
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

  it("draws a three-point path (click, drag, click, Enter) into one selected SVG layer", async () => {
    using _canvas = setup();
    const work = workOf([frameOf("f1", [], [])]);
    serveCanvas(native, work);
    const { screen, root, host, cached } = await mountCanvas(work, { inspector: true });
    try {
      useCanvasEditorStore.getState().setTool("pen");
      await vi.waitFor(() => expect(root.querySelector("[data-canvas-pen]")).toBeTruthy());
      const layer = root.querySelector("[data-canvas-pen]")!;
      press(root, layer, [50, 50]);
      // A drag pulls out the second anchor's handles: ahead under the pointer, mirrored behind.
      press(
        root,
        layer,
        [150, 50],
        [
          [165, 65],
          [180, 80],
        ],
      );
      press(root, layer, [150, 150]);
      await vi.waitFor(() =>
        expect(root.querySelector('[data-canvas-pen-anchors="3"]')).toBeTruthy(),
      );
      key(root, { key: "Enter", code: "Enter" });

      await vi.waitFor(() => expect(tagged(cached(), "path")).toBeTruthy());
      expect(native.canvas.editLayers).toHaveBeenCalledTimes(1);
      const svg = tagged(cached(), "svg")!;
      const style = svg.attributes.style!;
      const left = Number(/left:(-?[\d.]+)px/.exec(style)![1]);
      const top = Number(/top:(-?[\d.]+)px/.exec(style)![1]);
      // The viewBox starts at 0,0 and is the layer's own size.
      const [, , width, height] = svg.attributes.viewBox!.split(" ").map(Number);
      expect(style).toContain(`width:${width}px;height:${height}px`);
      // Back in the frame's coordinates, the anchors and handles are where the pointer put them.
      const [subpath] = parsePathData(tagged(cached(), "path")!.attributes.d!);
      const shift = (point: { x: number; y: number } | null) =>
        point && { x: Math.round(point.x + left), y: Math.round(point.y + top) };
      expect(subpath!.closed).toBe(false);
      expect(subpath!.nodes.map((node) => shift(node.anchor))).toEqual([
        { x: 50, y: 50 },
        { x: 150, y: 50 },
        { x: 150, y: 150 },
      ]);
      expect(shift(subpath!.nodes[1]!.out)).toEqual({ x: 180, y: 80 });
      expect(shift(subpath!.nodes[1]!.in)).toEqual({ x: 120, y: 20 });
      // Drawn, the new layer is selected with the Move tool back on.
      await vi.waitFor(() => expect(selection()).toEqual([svg.id]));
      expect(useCanvasEditorStore.getState().tool).toBe("move");
      expect(root.querySelector("[data-canvas-pen]")).toBeNull();
      expect(host("f1").shadowRoot!.querySelector("svg path")).toBeTruthy();

      // The inspector paints the path itself: its stroke width is the path's attribute.
      const strokeWidth = page.getByRole("textbox", { name: "Stroke width", exact: true });
      await expect.element(strokeWidth).toHaveValue("1");
      await strokeWidth.fill("3");
      await strokeWidth
        .element()
        .dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      await vi.waitFor(() =>
        expect(tagged(cached(), "path")!.attributes["stroke-width"]).toBe("3"),
      );
      // A drawn path has no fill yet: the section offers one.
      await expect
        .element(page.getByRole("button", { name: "Add Shape fill", exact: true }))
        .toBeVisible();
      // The SVG box's own fill is its background, apart from its shapes' paint.
      await expect
        .element(page.getByRole("button", { name: "Add Background", exact: true }))
        .toBeVisible();
      // Beside Shape stroke, an unset Border and Outline for the box stay out of the way.
      expect(document.body.textContent).toContain("Shape stroke");
      for (const name of ["Add Border", "Add Outline"])
        expect(page.getByRole("button", { name, exact: true }).elements()).toHaveLength(0);
      // The box grows out to whole pixels, so its X, Y, W and H read as round numbers.
      for (const value of [left, top, width, height]) expect(Number.isInteger(value)).toBe(true);
    } finally {
      await screen.unmount();
    }
  });

  it("edits a path in place: double-click, drag an anchor, undo, Escape", async () => {
    using _canvas = setup();
    // A drawn path at 40,40: right along the top, then down. The camera is panned and at 200%,
    // so the overlay maps through the canvas transform: `at` is a world point on screen.
    const at = (x: number, y: number): [number, number] => [10 + x * 2, 20 + y * 2];
    const work = workOf(
      [
        frameOf(
          "f1",
          [
            {
              id: "svg",
              type: "element",
              tag: "svg",
              attributes: {
                viewBox: "0 0 100 50",
                style:
                  "position:absolute;left:40px;top:40px;width:100px;height:50px;overflow:visible",
              },
              children: ["path"],
            },
            {
              id: "path",
              type: "element",
              tag: "path",
              attributes: { d: "M0 0 L100 0 L100 50", fill: "none", stroke: "#000000" },
              children: [],
            },
          ],
          ["svg"],
        ),
      ],
      { viewport: { x: 10, y: 20, zoom: 2 } },
    );
    serveCanvas(native, work);
    const { screen, root, host, cached } = await mountCanvas(work);
    try {
      press(root, host("f1"), at(90, 40));
      press(root, host("f1"), at(90, 40));
      await vi.waitFor(() => expect(root.querySelector("[data-canvas-path-edit]")).toBeTruthy());
      expect(selection()).toEqual(["svg"]);
      // Its selection handles give way to the path's own anchors.
      expect(root.querySelector("[data-canvas-handle]")).toBeNull();
      await vi.waitFor(() =>
        expect(root.querySelector('[data-canvas-pen-anchors="3"]')).toBeTruthy(),
      );

      const edit = root.querySelector("[data-canvas-path-edit]")!;
      press(root, edit, at(40, 40), [at(35, 35), at(30, 30)]);
      // The first anchor moved by -10,-10: the SVG refits around the path, which stays put.
      await vi.waitFor(() =>
        expect(tagged(cached(), "path")!.attributes.d).toBe("M0 0 L110 10 L110 60"),
      );
      const svg = tagged(cached(), "svg")!;
      expect(svg.attributes.viewBox).toBe("0 0 110 60");
      expect(svg.attributes.style).toContain("left:30px;top:30px;width:110px;height:60px");

      await mounted.editor!.undo();
      await vi.waitFor(() =>
        expect(tagged(cached(), "path")!.attributes.d).toBe("M0 0 L100 0 L100 50"),
      );
      expect(tagged(cached(), "svg")!.attributes.style).toContain("left:40px;top:40px");

      key(root, { key: "Escape", code: "Escape" });
      await vi.waitFor(() => expect(root.querySelector("[data-canvas-path-edit]")).toBeNull());
      expect(selection()).toEqual(["svg"]);
    } finally {
      await screen.unmount();
    }
  });
});
