import "../../../index.css";
import "../../../../../../matter/design.css";
import "../../../../../../matter/design-editor.css";

import type {
  CanvasComponent,
  CanvasComponentChangeInput,
  CanvasWork,
} from "@t3tools/contracts/matterDesign/canvasLibrary";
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
    changeComponents: vi.fn(),
  },
  contextMenu: { show: vi.fn() },
  dialogs: { confirm: vi.fn() },
}));
vi.mock("~/localApi", () => ({ ensureLocalApi: () => native, readLocalApi: () => native }));

import { toastManager } from "../../ui/toast";
import { flushCanvasCameras } from "../editor/canvasCamera";
import {
  at,
  element,
  frameOf,
  mountCanvas,
  mounted,
  resetCanvasStores,
  select,
  serveCanvas,
  text,
  viewportPoint,
  workOf,
} from "../editor/canvasEditorTestHarness";
import { COMPONENT_DRAG_TYPE } from "./canvasComponents";
import { CanvasComponentsPanel } from "./CanvasComponentsPanel";

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
const BUTTON: CanvasComponent = {
  id: "c1",
  name: "Button",
  pageId: "page1",
  frameId: "f1",
  layerId: "btn",
  createdAt: at(0),
};
const buttonStyle = "padding:8px;background-color:#ff0000";

/** A main (`btn`), an instance of it with a new fill and label (`inst`) and a plain layer. */
const work = (
  instance: Record<string, string> = {},
  components: CanvasComponent[] = [BUTTON],
): CanvasWork => ({
  ...workOf([
    frameOf(
      "f1",
      [
        element("btn", `position:absolute;left:20px;top:20px;${buttonStyle}`, ["btnText"], "div", {
          "data-name": "Button",
        }),
        text("btnText", "OK"),
        element(
          "inst",
          "position:absolute;left:20px;top:100px;padding:8px;background-color:#00ff00",
          ["instText"],
          "div",
          { "data-name": "Button", "data-instance-of": "c1", ...instance },
        ),
        text("instText", "Go"),
        element(
          "plain",
          "position:absolute;left:200px;top:20px;width:40px;height:40px",
          [],
          "div",
          {
            "data-name": "Badge",
          },
        ),
      ],
      ["btn", "inst", "plain"],
    ),
  ]),
  components,
});

const operations = () =>
  native.canvas.changeComponents.mock.calls.map(
    ([input]) => (input as CanvasComponentChangeInput).operation,
  );

async function mount({
  panel = false,
  instance = {},
  components,
}: {
  panel?: boolean;
  instance?: Record<string, string>;
  components?: CanvasComponent[];
} = {}) {
  resetCanvasStores();
  for (const mock of Object.values(native.canvas)) mock.mockReset();
  native.canvas.fontCatalog.mockResolvedValue({ families: [], available: true });
  native.canvas.getAsset.mockRejectedValue(new Error("no assets in this test"));
  const server = serveCanvas(native, work(instance, components));
  native.canvas.changeComponents.mockImplementation(async () => server.work);
  const canvas = await mountCanvas(work(instance, components), {
    inspector: true,
    children: panel ? <CanvasComponentsPanel className="h-[300px] w-[280px]" /> : null,
  });
  return {
    server,
    ...canvas,
    [Symbol.asyncDispose]: async () => {
      select([]);
      flushCanvasCameras();
      await canvas.screen.unmount();
    },
  };
}

describe("components in the editor", () => {
  it("makes the selected layer a component with ⌥⌘K", async () => {
    await using canvas = await mount();
    select([{ kind: "layer", frameId: "f1", layerId: "plain" }]);
    await vi.waitFor(() => expect(mounted.editor!.selection).toHaveLength(1));
    canvas.root.focus();
    canvas.root.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "k",
        code: "KeyK",
        altKey: true,
        metaKey: isMac,
        ctrlKey: !isMac,
        bubbles: true,
        cancelable: true,
      }),
    );
    await vi.waitFor(() =>
      expect(operations()).toEqual([
        expect.objectContaining({
          type: "create",
          name: "Badge",
          pageId: "page1",
          frameId: "f1",
          layerId: "plain",
        }),
      ]),
    );
  });

  it("refuses to make a layer inside an instance a component", async () => {
    await using _canvas = await mount();
    using toast = vi.spyOn(toastManager, "add");
    select([{ kind: "layer", frameId: "f1", layerId: "inst" }]);
    await vi.waitFor(() => expect(mounted.editor!.selection).toHaveLength(1));
    // Through the command the context menu and the key share.
    await mounted.editor!.commands.createComponent();
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Layers inside an instance can't become components." }),
    );
    expect(native.canvas.changeComponents).not.toHaveBeenCalled();
  });

  it("lists an instance's overrides and resets one, all, or detaches", async () => {
    await using _canvas = await mount();
    select([{ kind: "layer", frameId: "f1", layerId: "inst" }]);
    const overrides = page.getByRole("list", { name: "Overrides" });
    // Each row names the property it changes, then the value.
    await expect.element(overrides.getByText("Text", { exact: true })).toBeVisible();
    await expect.element(overrides.getByText("“Go”")).toBeVisible();
    await expect.element(overrides.getByText("background-color", { exact: true })).toBeVisible();
    await expect.element(overrides.getByText("#00ff00")).toBeVisible();

    await page.getByRole("button", { name: "Reset background-color: #00ff00" }).click();
    await vi.waitFor(() =>
      expect(operations().at(-1)).toEqual({
        type: "reset",
        pageId: "page1",
        frameId: "f1",
        layerId: "inst",
        overrides: ["style:btn:background-color"],
      }),
    );

    await page.getByRole("button", { name: "Reset all" }).click();
    await vi.waitFor(() =>
      expect(operations().at(-1)).toEqual({
        type: "reset",
        pageId: "page1",
        frameId: "f1",
        layerId: "inst",
      }),
    );

    await page.getByRole("button", { name: "Detach" }).click();
    await vi.waitFor(() =>
      expect(operations().at(-1)).toEqual({
        type: "detach",
        pageId: "page1",
        frameId: "f1",
        layerId: "inst",
      }),
    );
  });

  it("names an instance's link animation override as a phrase", async () => {
    await using _canvas = await mount({ instance: { "data-link-transition": "slide left 300ms" } });
    select([{ kind: "layer", frameId: "f1", layerId: "inst" }]);
    const overrides = page.getByRole("list", { name: "Overrides" });
    await expect.element(overrides.getByText("Link animation", { exact: true })).toBeVisible();
    await expect.element(overrides.getByText("Slide left · 300 ms", { exact: true })).toBeVisible();
  });

  it("places a fresh instance where a component row is dropped", async () => {
    await using canvas = await mount();
    const point = viewportPoint(canvas.root, 300, 250);
    const transfer = new DataTransfer();
    transfer.setData(COMPONENT_DRAG_TYPE, "c1");
    canvas.root.dispatchEvent(
      new DragEvent("drop", {
        dataTransfer: transfer,
        clientX: point.x,
        clientY: point.y,
        bubbles: true,
        cancelable: true,
      }),
    );
    await vi.waitFor(() => expect(native.canvas.editLayers).toHaveBeenCalled());
    const [operation] = native.canvas.editLayers.mock.calls.at(-1)![0].edit.operations;
    expect(operation).toMatchObject({ type: "insert_layers", parentId: null });
    const root = operation.layers.nodes.find(
      (node: { id: string }) => node.id === operation.layers.roots[0],
    );
    expect(root.attributes["data-instance-of"]).toBe("c1");
    expect(root.attributes.style).toContain("left:300px;top:250px");
    expect(root.attributes.style).toMatch(/background-color:\s?#ff0000/);
    await vi.waitFor(() =>
      expect(canvas.server.frame("f1").layers.roots).toContain(operation.layers.roots[0]),
    );
  });

  it("lists components with their instance count and selects the main from a row", async () => {
    await using _canvas = await mount({ panel: true });
    const row = page.getByRole("button", { name: /^Button/ });
    await expect.element(row.getByText("1 instance")).toBeVisible();
    // The thumbnail draws the main itself, scaled into its box.
    const thumb = document.querySelector<HTMLElement>('[data-component-row="c1"] [inert]')!;
    expect(thumb.shadowRoot?.textContent).toContain("OK");
    expect(thumb.style.transform).toMatch(/scale\(/);
    // The renderer's host clips to its own size, so it needs a height to show the main at all.
    const host = thumb.getBoundingClientRect();
    const main = thumb.shadowRoot!.querySelector("[data-matter-layer-id]")!.getBoundingClientRect();
    expect(main.height).toBeGreaterThan(0);
    expect(main.top).toBeGreaterThanOrEqual(host.top);
    expect(main.bottom).toBeLessThanOrEqual(host.bottom);
    await row.click();
    await vi.waitFor(() =>
      expect(mounted.editor!.selection).toEqual([{ kind: "layer", frameId: "f1", layerId: "btn" }]),
    );
    await expect.element(page.getByText("Main component", { exact: true })).toBeVisible();
    await expect
      .element(page.getByRole("textbox", { name: "Component name" }))
      .toHaveValue("Button");
  });

  it("starts set, component and variant names on one column and spells variant props out", async () => {
    const variant = (id: string, kind: string): CanvasComponent => ({
      ...BUTTON,
      id,
      name: "Badge",
      layerId: "plain",
      variant: { kind },
    });
    await using _canvas = await mount({
      panel: true,
      components: [BUTTON, variant("v1", "primary"), variant("v2", "ghost")],
    });
    const nameLeft = (element: Element) => element.getBoundingClientRect().left;
    const standalone = page.getByRole("button", { name: /^Button/ }).getByText("Button");
    await expect.element(standalone).toBeVisible();
    const setName = document.querySelector('[data-component-set="Badge"] .truncate')!;
    expect(nameLeft(setName)).toBeCloseTo(nameLeft(standalone.element()), 0);
    const primary = document.querySelector('[data-component-row="v1"] .truncate')!;
    expect(primary.textContent).toBe("Kind: Primary");
    expect(nameLeft(primary)).toBeGreaterThan(nameLeft(setName));
  });
});
