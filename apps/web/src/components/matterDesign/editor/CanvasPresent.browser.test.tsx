import "../../../index.css";
import "../../../../../../matter/design.css";
import "../../../../../../matter/design-editor.css";

import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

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
  resetCanvasStores,
  select,
  serveCanvas,
  workOf,
} from "./canvasEditorTestHarness";
import { useCanvasPrototypeStore } from "./canvasPrototype";

/** Two frames: a button on Home links to Details, which is listed first but is not the start. */
const work = (link: Record<string, string> = {}, tag = "div") =>
  workOf([
    frameOf(
      "details",
      [element("panel", "width:120px;height:80px;background:#00ff00")],
      ["panel"],
      { title: "Details", x: 500 },
    ),
    frameOf(
      "home",
      [
        element(
          "cta",
          "position:absolute;left:20px;top:20px;width:100px;height:40px;background:#ff0000",
          [],
          tag,
          link,
        ),
      ],
      ["cta"],
      { title: "Home", flowStart: true },
    ),
  ]);

const player = () => document.querySelector<HTMLElement>("[data-canvas-present]");
const shown = (frameId: string) =>
  document.querySelector<HTMLElement>(`[data-canvas-present-frame="${frameId}"]`);
const presentedLayer = (frameId: string, layerId: string) =>
  shown(frameId)!.firstElementChild!.shadowRoot!.querySelector<HTMLElement>(
    `[data-matter-layer-id="${layerId}"]`,
  )!;

/** A primary-button press, as the pointer gives it: a disabled button never gets a click. */
const press = (target: HTMLElement) => {
  const { left, top } = target.getBoundingClientRect();
  const init = { bubbles: true, composed: true, button: 0, clientX: left + 4, clientY: top + 4 };
  target.dispatchEvent(new PointerEvent("pointerdown", init));
  target.dispatchEvent(new PointerEvent("pointerup", init));
};

describe("present mode", () => {
  it("follows a link, goes back, flashes hotspots on a miss and closes on Esc", async () => {
    resetCanvasStores();
    const linked = work({ "data-link-to": "details", "data-link-transition": "slide left 120ms" });
    serveCanvas(native, linked);
    await mountCanvas(linked, { toolbar: true });

    await page.getByRole("button", { name: "Present", exact: true }).click();
    // It opens on the page's flow start, not its first frame.
    await vi.waitFor(() => expect(shown("home")).toBeTruthy());
    expect(shown("details")).toBeNull();

    // A click beside every link outlines the links instead.
    press(shown("home")!);
    await vi.waitFor(() =>
      expect(document.querySelector('[data-canvas-present-hotspot="cta"]')).toBeTruthy(),
    );

    press(presentedLayer("home", "cta"));
    await vi.waitFor(() => expect(shown("details")).toBeTruthy());
    // The slide ends with only the new frame left.
    await vi.waitFor(() => expect(shown("home")).toBeNull());

    await userEvent.keyboard("{ArrowLeft}");
    await vi.waitFor(() => expect(shown("home")).toBeTruthy());
    await vi.waitFor(() => expect(shown("details")).toBeNull());

    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(player()).toBeNull());
    expect(useCanvasPrototypeStore.getState().present).toBeNull();
  });

  it("follows a link on a button, which the renderer disables", async () => {
    resetCanvasStores();
    const linked = work({ "data-link-to": "details" }, "button");
    serveCanvas(native, linked);
    await mountCanvas(linked, { toolbar: true });

    await page.getByRole("button", { name: "Present", exact: true }).click();
    await vi.waitFor(() => expect(shown("home")).toBeTruthy());
    expect(presentedLayer("home", "cta").matches(":disabled")).toBe(true);
    press(presentedLayer("home", "cta"));
    await vi.waitFor(() => expect(shown("details")).toBeTruthy());

    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(player()).toBeNull());
  });

  it("links a layer from the Prototype tab and draws its arrow", async () => {
    resetCanvasStores();
    useCanvasPrototypeStore.getState().setTab("design");
    serveCanvas(native, work());
    const { cached, root } = await mountCanvas(work(), { inspector: true });
    select([{ kind: "layer", frameId: "home", layerId: "cta" }]);

    await page.getByRole("tab", { name: "Prototype", exact: true }).click();
    expect(root.querySelector("[data-canvas-prototype-arrows]")).toBeNull();
    await page.getByRole("combobox", { name: "Link to", exact: true }).click();
    await page.getByRole("option", { name: "Details", exact: true }).click();

    await vi.waitFor(() => {
      const node = cached()
        .pages[0]!.frames.find((frame) => frame.id === "home")!
        .layers.nodes.find((item) => item.id === "cta");
      expect(node?.type === "element" ? node.attributes["data-link-to"] : null).toBe("details");
    });
    await vi.waitFor(() =>
      expect(root.querySelector('[data-canvas-prototype-link="home:cta"]')).toBeTruthy(),
    );
    // The Design tab hides the arrows again.
    await page.getByRole("tab", { name: "Design", exact: true }).click();
    await vi.waitFor(() => expect(root.querySelector("[data-canvas-prototype-arrows]")).toBeNull());
  });

  it("shows the link a layer clicks through, from the linked layer holding it", async () => {
    resetCanvasStores();
    useCanvasPrototypeStore.getState().setTab("prototype");
    const frames = workOf([
      frameOf("details", [element("panel", "width:120px;height:80px")], ["panel"], {
        title: "Details",
        x: 500,
      }),
      frameOf(
        "home",
        [
          element("cta", "width:100px;height:40px", ["label"], "div", {
            "data-link-to": "details",
            "data-name": "CTA",
            "data-instance-of": "c1",
          }),
          element("label", "display:block;height:20px"),
        ],
        ["cta"],
        { title: "Home" },
      ),
    ]);
    const linked = {
      ...frames,
      components: [
        {
          id: "c1",
          name: "Button",
          variant: { kind: "primary" },
          pageId: "page1",
          frameId: "details",
          layerId: "panel",
          createdAt: frames.createdAt,
        },
      ],
    };
    serveCanvas(native, linked);
    await mountCanvas(linked, { inspector: true });
    select([{ kind: "layer", frameId: "home", layerId: "label" }]);

    await vi.waitFor(() =>
      expect(
        page.getByRole("combobox", { name: "Link to", exact: true }).element().textContent,
      ).toContain("Details"),
    );
    const hint = document.querySelector("[data-canvas-inherited-link]");
    // An instance is named as the canvas labels it, not by its layer name.
    expect(hint?.textContent).toContain("Via Button · Kind: Primary");
    await page.getByRole("button", { name: "Select layer", exact: true }).click();
    await vi.waitFor(() =>
      expect(document.querySelector("[data-canvas-inherited-link]")).toBeNull(),
    );
  });
});
