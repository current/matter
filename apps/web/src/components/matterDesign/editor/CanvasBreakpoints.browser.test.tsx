import "../../../index.css";
import "../../../../../../matter/design.css";
import "../../../../../../matter/design-editor.css";

import { page } from "vite-plus/test/browser";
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

import {
  element,
  frameOf,
  mountCanvas,
  mounted,
  nextFrame,
  pointer,
  resetCanvasStores,
  select,
  selection,
  serveCanvas,
  viewportPoint,
  workOf,
} from "./canvasEditorTestHarness";
import { useCanvasPrototypeStore } from "./canvasPrototype";

// A 240px frame 40px down, so its 160px Phone view sits at x 320–480 and its label on screen.
const f1 = frameOf(
  "f1",
  [
    element(
      "box",
      "position:absolute;left:10px;top:10px;width:100px;height:40px;background:#ff0000",
      [],
      "div",
      { "data-bp-style-160": "width:60px" },
    ),
  ],
  ["box"],
  { width: 240, height: 200, y: 40, breakpoints: [{ name: "Phone", width: 160 }] },
);

const view = () => document.querySelector<HTMLElement>('[data-canvas-breakpoint-view="f1@160"]');
const viewLayer = (id: string) =>
  view()?.shadowRoot?.querySelector<HTMLElement>(`[data-matter-layer-id="${id}"]`) ?? null;

async function mount() {
  await page.viewport(1200, 900);
  resetCanvasStores();
  for (const mock of Object.values(native.canvas)) mock.mockReset();
  native.canvas.fontCatalog.mockResolvedValue({ families: [], available: true });
  native.canvas.getAsset.mockRejectedValue(new Error("no assets in this test"));
  const server = serveCanvas(native, workOf([f1]));
  const canvas = await mountCanvas(workOf([f1]), { inspector: true });
  const attributes = () => {
    const node = server.frame("f1").layers.nodes.find((item) => item.id === "box");
    return node?.type === "element" ? node.attributes : {};
  };
  return {
    server,
    attributes,
    ...canvas,
    [Symbol.asyncDispose]: async () => {
      select([]);
      await canvas.screen.unmount();
    },
  };
}

async function typeInto(name: string, value: string) {
  const field = page.getByRole("textbox", { name, exact: true });
  await field.fill(value);
  field
    .element()
    .dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
}

describe("breakpoints", () => {
  it("renders each breakpoint beside the frame with its overrides", async () => {
    await using canvas = await mount();
    await vi.waitFor(() => expect(viewLayer("box")).toBeTruthy());
    expect(getComputedStyle(viewLayer("box")!).width).toBe("60px");
    expect(getComputedStyle(canvas.layer("box")!).width).toBe("100px");
    expect(
      view()!.getBoundingClientRect().left - canvas.host("f1").getBoundingClientRect().left,
    ).toBe(320);
  });

  it("edits a layer at a breakpoint as that width's override, resets it and undoes", async () => {
    await using canvas = await mount();
    const { root, attributes } = canvas;
    await vi.waitFor(() => expect(viewLayer("box")).toBeTruthy());
    const at = viewportPoint(root, 340, 70);
    pointer(viewLayer("box")!, "pointerdown", at.x, at.y);
    pointer(viewLayer("box")!, "pointerup", at.x, at.y);
    await vi.waitFor(() => expect(selection()).toEqual(["box"]));
    expect(mounted.editor!.breakpoint).toEqual({ frameId: "f1", width: 160 });
    // The inspector reads the layer as it is at 160px.
    await expect.element(page.getByRole("heading", { name: "Phone · 160" })).toBeVisible();
    await expect
      .element(page.getByRole("textbox", { name: "Width", exact: true }))
      .toHaveValue("60");
    await typeInto("Width", "80");
    await vi.waitFor(() => expect(attributes()["data-bp-style-160"]).toBe("width:80px"));
    expect(attributes().style).toContain("width:100px");
    await vi.waitFor(() => expect(getComputedStyle(viewLayer("box")!).width).toBe("80px"));
    expect(getComputedStyle(canvas.layer("box")!).width).toBe("100px");

    await page.getByRole("button", { name: "Reset width" }).click();
    await vi.waitFor(() => expect(attributes()["data-bp-style-160"]).toBeUndefined());
    await vi.waitFor(() => expect(getComputedStyle(viewLayer("box")!).width).toBe("100px"));
    await mounted.editor!.undo();
    await vi.waitFor(() => expect(attributes()["data-bp-style-160"]).toBe("width:80px"));
    await mounted.editor!.undo();
    await vi.waitFor(() => expect(attributes()["data-bp-style-160"]).toBe("width:60px"));
    expect(attributes().style).toContain("width:100px");
  });

  it("moves a layer in a breakpoint view into that width's override", async () => {
    await using canvas = await mount();
    const { root, attributes } = canvas;
    await vi.waitFor(() => expect(viewLayer("box")).toBeTruthy());
    const at = viewportPoint(root, 340, 70);
    pointer(viewLayer("box")!, "pointerdown", at.x, at.y);
    await nextFrame();
    for (const [dx, dy] of [
      [5, 0],
      [15, 10],
      [20, 20],
    ] as const) {
      pointer(viewLayer("box")!, "pointermove", at.x + dx, at.y + dy);
      await nextFrame();
    }
    pointer(viewLayer("box")!, "pointerup", at.x + 20, at.y + 20);
    await vi.waitFor(() =>
      expect(attributes()["data-bp-style-160"]).toBe("width:60px;left:30px;top:30px"),
    );
    expect(attributes().style).toContain("left:10px");
    expect(getComputedStyle(canvas.layer("box")!).left).toBe("10px");
  });

  it("adds, renames, resizes and removes breakpoints from the frame's inspector", async () => {
    await using canvas = await mount();
    const { server, attributes } = canvas;
    select([{ kind: "frame", frameId: "f1" }]);
    await page.getByRole("button", { name: "Add a breakpoint" }).click();
    await page.getByRole("menuitem", { name: /Custom width/ }).click();
    await vi.waitFor(() =>
      expect(server.frame("f1").breakpoints).toEqual([
        { name: "Phone", width: 160 },
        { name: "Custom", width: 80 },
      ]),
    );
    // Adding one opens it for editing.
    expect(mounted.editor!.breakpoint).toEqual({ frameId: "f1", width: 80 });

    const names = page.getByRole("textbox", { name: "Breakpoint name", exact: true });
    await names.first().fill("Small");
    (names.first().element() as HTMLInputElement).blur();
    await vi.waitFor(() => expect(server.frame("f1").breakpoints?.[0]?.name).toBe("Small"));

    // A new width carries the breakpoint's overrides along.
    const widths = page.getByRole("textbox", { name: "Breakpoint width", exact: true });
    await widths.first().fill("200");
    widths
      .first()
      .element()
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await vi.waitFor(() => expect(server.frame("f1").breakpoints?.[0]?.width).toBe(200));
    expect(attributes()["data-bp-style-200"]).toBe("width:60px");
    expect(attributes()["data-bp-style-160"]).toBeUndefined();

    // The frame cannot be narrowed to a breakpoint's width.
    const frameWidth = page.getByRole("textbox", { name: "Width", exact: true });
    await frameWidth.fill("150");
    frameWidth
      .element()
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await vi.waitFor(() => expect(server.frame("f1").width).toBe(201));

    await page.getByRole("button", { name: "Remove Small and its override on 1 layer" }).click();
    await vi.waitFor(() =>
      expect(server.frame("f1").breakpoints).toEqual([{ name: "Custom", width: 80 }]),
    );
    expect(attributes()["data-bp-style-200"]).toBeUndefined();
    await mounted.editor!.undo();
    await vi.waitFor(() => expect(attributes()["data-bp-style-200"]).toBe("width:60px"));
  });

  it("presents at the breakpoint being edited and switches widths", async () => {
    await using _canvas = await mount();
    mounted.editor!.setBreakpoint("f1", 160);
    useCanvasPrototypeStore
      .getState()
      .startPresenting({ workId: "work1", pageId: "page1", frameId: "f1" });
    const presented = () =>
      document.querySelector<HTMLElement>('[data-canvas-present-frame="f1"]')?.firstElementChild;
    const box = () =>
      presented()?.shadowRoot?.querySelector<HTMLElement>('[data-matter-layer-id="box"]') ?? null;
    await vi.waitFor(() => expect(box()).toBeTruthy());
    expect(getComputedStyle(presented()!).width).toBe("160px");
    expect(getComputedStyle(box()!).width).toBe("60px");
    await page.getByRole("button", { name: "Width", exact: true }).click();
    await page.getByRole("menuitem", { name: /Full width/ }).click();
    await vi.waitFor(() => expect(getComputedStyle(presented()!).width).toBe("240px"));
    expect(getComputedStyle(box()!).width).toBe("100px");
    useCanvasPrototypeStore.getState().stopPresenting();
  });
});
