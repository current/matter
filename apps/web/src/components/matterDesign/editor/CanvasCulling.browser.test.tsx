import "../../../index.css";
import "../../../../../../matter/design.css";
import "../../../../../../matter/design-editor.css";

import type { CanvasCommentThread } from "@t3tools/contracts/matterDesign/canvasLibrary";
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

import { storeCanvasWork } from "../canvasWorkCache";
import { flushCanvasCameras } from "./canvasCamera";
import { createCanvasFrameCuller } from "./canvasFrameCulling";
import { CANVAS_LOD_ATTRIBUTE } from "./canvasLevelOfDetail";
import {
  element,
  frameOf,
  mountCanvas,
  mounted,
  resetCanvasStores,
  select,
  serveCanvas,
  text,
  workOf,
} from "./canvasEditorTestHarness";

// "near" sits at the viewport's origin (600×400, camera at 0,0 100%); "far" is ten viewports
// to the right, where the camera starts nowhere near it.
const frame = (id: string, x: number, label: string) =>
  frameOf(
    id,
    [
      element(`${id}-card`, "position:absolute;left:20px;top:20px;width:120px;height:60px", [
        `${id}-text`,
      ]),
      text(`${id}-text`, label),
    ],
    [`${id}-card`],
    { x, style: "background:#123456" },
  );
const work = () => workOf([frame("near", 0, "Near"), frame("far", 6000, "Far")]);

const layers = (host: HTMLElement) =>
  host.shadowRoot?.querySelectorAll("[data-matter-layer-id]").length ?? 0;
const camera = (x: number, zoom = 1) => mounted.editor!.setViewport({ x, y: 0, zoom });

describe("frames away from the camera keep their layers out of the DOM", () => {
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

  it("builds a frame as it nears the camera and hides it once it leaves", async () => {
    using _canvas = setup();
    serveCanvas(native, work());
    const { screen, host, layer } = await mountCanvas(work());
    try {
      await vi.waitFor(() => expect(layer("near-card", "near")).not.toBeNull());
      // Off camera: only the frame's root, in the frame's own fill.
      expect(layers(host("far"))).toBe(0);
      const root = [...host("far").shadowRoot!.children].find(
        (child) => child.localName === "div",
      )!;
      expect(getComputedStyle(root).backgroundColor).toBe("rgb(18, 52, 86)");

      camera(-6000);
      await vi.waitFor(() => expect(layer("far-card", "far")?.textContent).toBe("Far"));
      // The frame the camera left keeps its DOM but skips rendering until it comes back.
      await vi.waitFor(() =>
        expect(host("near").style.getPropertyValue("content-visibility")).toBe("hidden"),
      );
      expect(layer("near-card", "near")).not.toBeNull();

      camera(0);
      await vi.waitFor(() =>
        expect(host("near").style.getPropertyValue("content-visibility")).toBe(""),
      );
    } finally {
      await screen.unmount();
    }
  });

  it("builds a selected frame wherever the camera is", async () => {
    using _canvas = setup();
    serveCanvas(native, work());
    const { screen, host, layer } = await mountCanvas(work());
    try {
      await vi.waitFor(() => expect(layer("near-card", "near")).not.toBeNull());
      expect(layers(host("far"))).toBe(0);
      select([{ kind: "layer", frameId: "far", layerId: "far-card" }]);
      await vi.waitFor(() => expect(layer("far-card", "far")).not.toBeNull());
      expect(
        mounted.editor!.elementFor({ kind: "layer", frameId: "far", layerId: "far-card" }),
      ).not.toBeNull();
    } finally {
      await screen.unmount();
    }
  });

  it("shows a change written while a frame was off camera once it comes into view", async () => {
    using _canvas = setup();
    serveCanvas(native, work());
    const { screen, cache, layer, cached } = await mountCanvas(work());
    try {
      await vi.waitFor(() => expect(layer("near-card", "near")).not.toBeNull());
      const before = cached();
      // An agent rewrites the off-camera frame's text.
      storeCanvasWork(cache, {
        ...before,
        updatedAt: new Date(Date.parse(before.updatedAt) + 1000).toISOString(),
        pages: before.pages.map((page) => ({
          ...page,
          frames: page.frames.map((item) =>
            item.id === "far"
              ? {
                  ...item,
                  revision: item.revision + 1,
                  layers: {
                    ...item.layers,
                    nodes: item.layers.nodes.map((node) =>
                      node.id === "far-text" ? text("far-text", "Written off camera") : node,
                    ),
                  },
                }
              : item,
          ),
        })),
      });
      camera(-6000);
      await vi.waitFor(() =>
        expect(layer("far-card", "far")?.textContent).toBe("Written off camera"),
      );
    } finally {
      await screen.unmount();
    }
  });

  it("moves a comment pin onto its layer once the layer's frame is built", async () => {
    using _canvas = setup();
    const at = "2026-01-01T00:00:00.000Z";
    const note: CanvasCommentThread = {
      id: "note",
      frameId: "far",
      layerId: "far-card",
      x: 10,
      y: 10,
      status: "open",
      createdAt: at,
      updatedAt: at,
      messages: [{ id: "m1", author: { kind: "user" }, text: "Tighter", createdAt: at }],
    };
    const commented = workOf([frame("near", 0, "Near"), frame("far", 6000, "Far")], {
      comments: [note],
    });
    serveCanvas(native, commented);
    const { screen, root, host, layer } = await mountCanvas(commented);
    try {
      await vi.waitFor(() => expect(layer("near-card", "near")).not.toBeNull());
      // Its layer is not built yet: the pin waits on the frame.
      expect(layers(host("far"))).toBe(0);

      camera(-6000);
      const pin = root.querySelector<HTMLElement>("[data-canvas-pin-anchor]")!;
      await vi.waitFor(() => {
        const card = layer("far-card", "far")!.getBoundingClientRect();
        const box = pin.getBoundingClientRect();
        expect(Math.abs(box.left - (card.left + 10))).toBeLessThan(1);
        expect(Math.abs(box.top - (card.top + 10))).toBeLessThan(1);
      });
    } finally {
      await screen.unmount();
    }
  });

  it("composites the world while zoomed out and keeps camera variables off frame layers", async () => {
    using _canvas = setup();
    serveCanvas(native, work());
    const { screen, root, layer } = await mountCanvas(work());
    try {
      await vi.waitFor(() => expect(layer("near-card", "near")).not.toBeNull());
      const world = root.querySelector<HTMLElement>("[data-canvas-world]")!;
      expect(world.hasAttribute(CANVAS_LOD_ATTRIBUTE)).toBe(false);
      // The overlay reads the camera's variables; frame layers never see them change.
      expect(getComputedStyle(root).getPropertyValue("--canvas-zoom")).toBe("1");
      expect(getComputedStyle(layer("near-card", "near")!).getPropertyValue("--canvas-zoom")).toBe(
        "",
      );

      camera(100, 0.1);
      await vi.waitFor(() => expect(world.hasAttribute(CANVAS_LOD_ATTRIBUTE)).toBe(true));
      // Labels keep their screen size with the live zoom written on them.
      const label = root.querySelector<HTMLElement>('[data-canvas-frame-label="near"]')!;
      expect(label.style.getPropertyValue("--canvas-zoom")).toBe("0.1");

      camera(0, 1);
      await vi.waitFor(() => expect(world.hasAttribute(CANVAS_LOD_ATTRIBUTE)).toBe(false));
      expect(label.style.getPropertyValue("--canvas-zoom")).toBe("1");
    } finally {
      await screen.unmount();
    }
  });

  it("keeps building after a remount disposed it mid-page (StrictMode)", async () => {
    const culler = createCanvasFrameCuller();
    const frames = Array.from({ length: 6 }, (_, index) => ({
      id: `f${index}`,
      x: index * 120,
      y: 0,
      width: 100,
      height: 100,
    }));
    culler.update({ view: { x: 0, y: 0, zoom: 1 }, size: { width: 800, height: 600 }, frames });
    const built = new Set<string>();
    // Each build spends a whole animation frame's budget, as a dense frame does.
    let clock = 0;
    const now = vi.spyOn(performance, "now").mockImplementation(() => clock);
    const slowBuild = (id: string) => () => {
      clock += 30;
      built.add(id);
    };
    const mount = () => {
      for (const frame of frames) {
        culler.watch(frame.id, () => {});
        culler.build(frame.id, slowBuild(frame.id));
      }
    };
    mount();
    culler.dispose();
    mount();
    try {
      await vi.waitFor(() => expect(built.size).toBe(frames.length), { timeout: 3_000 });
    } finally {
      culler.dispose();
      now.mockRestore();
    }
  });
});
