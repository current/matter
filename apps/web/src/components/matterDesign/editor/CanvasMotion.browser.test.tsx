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

import type { DesignFrame } from "@t3tools/contracts";
import { DESIGN_HOVERED_ATTRIBUTE, DESIGN_HOVER_PREVIEW_ATTRIBUTE } from "../lib/designMotion";
import { flushCanvasCameras } from "./canvasCamera";
import {
  setCanvasHoverPreview,
  setCanvasMotionPlayback,
  useCanvasMotionStore,
} from "./canvasMotion";
import {
  element,
  frameOf,
  mountCanvas,
  nextFrame,
  pointer,
  resetCanvasStores,
  serveCanvas,
  viewportPoint,
  workOf,
} from "./canvasEditorTestHarness";

const fade = (duration: number): DesignFrame =>
  frameOf(
    "f1",
    [
      element(
        "card",
        `position:absolute;left:20px;top:20px;width:200px;height:100px;opacity:0.8;animation:fade ${duration}ms linear`,
      ),
    ],
    ["card"],
    {
      keyframes: [
        {
          name: "fade",
          steps: [
            { offsets: "0%", style: "opacity:0" },
            { offsets: "100%", style: "opacity:1" },
          ],
        },
      ],
    },
  );

const button = (label: string) =>
  document.querySelector<HTMLButtonElement>(`[data-canvas-toolbar] [aria-label="${label}"]`);
const timeline = () =>
  document.querySelector<HTMLInputElement>('[data-canvas-toolbar] input[type="range"]')!;
/** Moves the range input the way a drag does, so React's onChange runs. */
function scrubTo(fraction: number) {
  const input = timeline();
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
    input,
    String(fraction),
  );
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("motion playback on the canvas", () => {
  const setup = (): Disposable => {
    resetCanvasStores();
    useCanvasMotionStore.setState({ playback: {}, hoverPreview: {} });
    for (const mock of Object.values(native.canvas)) mock.mockReset();
    return {
      [Symbol.dispose]() {
        setCanvasMotionPlayback("work1", null);
        flushCanvasCameras();
      },
    };
  };

  it("rests until played, scrubs to a moment, and stops back to the still design", async () => {
    using _canvas = setup();
    const work = workOf([fade(10_000)]);
    serveCanvas(native, work);
    const { layer, host } = await mountCanvas(work, { toolbar: true });
    const root = () => host("f1").shadowRoot!.lastElementChild as HTMLElement;
    await vi.waitFor(() => expect(layer("card")).toBeTruthy());

    // Rest: the layer's own style and no animation at all.
    expect(getComputedStyle(layer("card")!).opacity).toBe("0.8");
    expect(root().getAnimations({ subtree: true })).toEqual([]);

    button("Play motion")!.click();
    await vi.waitFor(() => expect(button("Pause")).toBeTruthy());
    expect(root().getAttribute("data-matter-motion")).toBe("play");
    expect(
      root()
        .getAnimations({ subtree: true })
        .map((item) => item.playState),
    ).toEqual(["running"]);

    // Scrubbing pauses at that moment: halfway through a linear 0 → 1 fade.
    scrubTo(0.5);
    await vi.waitFor(() => expect(button("Play motion")).toBeTruthy());
    expect(root().getAttribute("data-matter-motion")).toBe("seek");
    expect(Number(getComputedStyle(layer("card")!).opacity)).toBeCloseTo(0.5, 2);
    expect(
      root()
        .getAnimations({ subtree: true })
        .map((item) => item.playState),
    ).toEqual(["paused"]);

    button("Stop motion")!.click();
    await vi.waitFor(() => expect(button("Stop motion")).toBeNull());
    expect(root().hasAttribute("data-matter-motion")).toBe(false);
    expect(root().getAnimations({ subtree: true })).toEqual([]);
    expect(getComputedStyle(layer("card")!).opacity).toBe("0.8");
  });

  it("settles when finite motion ends, so nothing keeps running", async () => {
    using _canvas = setup();
    const work = workOf([fade(120)]);
    serveCanvas(native, work);
    const { layer, host } = await mountCanvas(work, { toolbar: true });
    await vi.waitFor(() => expect(layer("card")).toBeTruthy());

    button("Play motion")!.click();
    await vi.waitFor(() => expect(button("Pause")).toBeTruthy());
    await vi.waitFor(() => expect(button("Play motion")).toBeTruthy());
    const root = host("f1").shadowRoot!.lastElementChild as HTMLElement;
    expect(useCanvasMotionStore.getState().playback.work1).toMatchObject({
      playing: false,
      time: 120,
    });
    expect(root.getAnimations({ subtree: true }).some((item) => item.playState === "running")).toBe(
      false,
    );
  });

  it("keeps the canvas still under reduced motion", async () => {
    using _canvas = setup();
    const reduce = vi.spyOn(window, "matchMedia").mockImplementation(
      (query) =>
        ({
          matches: query.includes("reduce"),
          media: query,
          addEventListener: () => {},
          removeEventListener: () => {},
        }) as unknown as MediaQueryList,
    );
    using _reduce = reduce;
    const work = workOf([fade(10_000)]);
    serveCanvas(native, work);
    const { layer, host } = await mountCanvas(work, { toolbar: true });
    await vi.waitFor(() => expect(layer("card")).toBeTruthy());

    const play = button("Reduced motion is on, so the canvas stays still")!;
    play.click();
    expect(timeline().disabled).toBe(true);
    expect(useCanvasMotionStore.getState().playback.work1).toBeUndefined();
    const root = host("f1").shadowRoot!.lastElementChild as HTMLElement;
    expect(root.getAnimations({ subtree: true })).toEqual([]);
  });

  it("previews hover styles on the layer the pointer is over, only while on", async () => {
    using _canvas = setup();
    const work = workOf([
      frameOf(
        "f1",
        [
          element("card", "position:absolute;left:20px;top:20px;width:200px;height:100px", ["cta"]),
          element(
            "cta",
            "position:absolute;left:10px;top:10px;width:80px;height:30px;background-color:rgb(0, 0, 0)",
            [],
            "div",
            { "data-hover-style": "background-color:rgb(255, 0, 0)" },
          ),
        ],
        ["card"],
      ),
    ]);
    serveCanvas(native, work);
    const { layer, host, root: viewport } = await mountCanvas(work, { toolbar: true });
    await vi.waitFor(() => expect(layer("cta")).toBeTruthy());
    const root = host("f1").shadowRoot!.lastElementChild as HTMLElement;
    /** `deep`: ⌘ (Ctrl elsewhere) hovers the deepest layer, as it selects one. */
    const hoverAt = async (x: number, y: number, deep = false) => {
      const point = viewportPoint(viewport, x, y);
      pointer(viewport, "pointermove", point.x, point.y, {
        buttons: 0,
        metaKey: deep,
        ctrlKey: deep,
      });
      await nextFrame();
    };

    await hoverAt(60, 60);
    expect(layer("card")!.hasAttribute(DESIGN_HOVERED_ATTRIBUTE)).toBe(false);
    expect(getComputedStyle(layer("cta")!).backgroundColor).toBe("rgb(0, 0, 0)");

    button("Preview interactions")!.click();
    await vi.waitFor(() => expect(root.hasAttribute(DESIGN_HOVER_PREVIEW_ATTRIBUTE)).toBe(true));
    // The hit test hovers the top-level card; its subtree's hover styles need the layer itself.
    await vi.waitFor(() =>
      expect(layer("card")!.hasAttribute(DESIGN_HOVERED_ATTRIBUTE)).toBe(true),
    );
    expect(root.hasAttribute(DESIGN_HOVERED_ATTRIBUTE)).toBe(true);
    expect(getComputedStyle(layer("cta")!).backgroundColor).toBe("rgb(0, 0, 0)");

    // Hovering the child itself gives it its hover style.
    await hoverAt(40, 40, true);
    await vi.waitFor(() => expect(layer("cta")!.hasAttribute(DESIGN_HOVERED_ATTRIBUTE)).toBe(true));
    expect(getComputedStyle(layer("cta")!).backgroundColor).toBe("rgb(255, 0, 0)");

    setCanvasHoverPreview("work1", false);
    await vi.waitFor(() => expect(root.hasAttribute(DESIGN_HOVER_PREVIEW_ATTRIBUTE)).toBe(false));
    expect(layer("cta")!.hasAttribute(DESIGN_HOVERED_ATTRIBUTE)).toBe(false);
    expect(getComputedStyle(layer("cta")!).backgroundColor).toBe("rgb(0, 0, 0)");
  });
});
