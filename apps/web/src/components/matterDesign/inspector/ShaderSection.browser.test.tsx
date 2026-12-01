import "../../../index.css";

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
  workOf,
} from "../editor/canvasEditorTestHarness";

const work = () =>
  workOf([
    frameOf(
      "f1",
      [
        element("glow", "position:absolute;inset:0", [], "matter-shader", {
          type: "mesh-gradient",
          params: '{"colors":["#ff0000","#0000ff"],"distortion":0.5}',
        }),
      ],
      ["glow"],
    ),
  ]);

async function mount(options: { toolbar?: boolean } = {}) {
  await page.viewport(1200, 900);
  resetCanvasStores();
  localStorage.clear();
  for (const mock of Object.values(native.canvas)) mock.mockReset();
  native.canvas.fontCatalog.mockResolvedValue({ families: [], available: true });
  native.canvas.getAsset.mockRejectedValue(new Error("no assets in this test"));
  const server = serveCanvas(native, work());
  const mounted = await mountCanvas(work(), { inspector: true, ...options });
  return {
    server,
    ...mounted,
    [Symbol.asyncDispose]: async () => {
      select([]);
      await mounted.screen.unmount();
    },
  };
}

const savedShader = (server: ReturnType<typeof serveCanvas>, id = "glow") => {
  const node = server.frame("f1").layers.nodes.find((item) => item.id === id);
  return node?.type === "element" ? node.attributes : {};
};

describe("shader section", () => {
  it("edits a shader layer's params, speed and type, saving canonical attributes", async () => {
    await using canvas = await mount();
    const { server } = canvas;
    select([{ kind: "layer", frameId: "f1", layerId: "glow" }]);
    const distortion = page.getByRole("textbox", { name: "Distortion", exact: true });
    await expect.element(distortion).toHaveValue("0.5");
    await distortion.fill("3");
    distortion
      .element()
      .dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
      );
    // Clamped to the param's range before it is saved.
    await vi.waitFor(() =>
      expect(JSON.parse(savedShader(server).params!)).toEqual({
        colors: ["#ff0000", "#0000ff"],
        distortion: 1,
      }),
    );
    const speed = page.getByRole("textbox", { name: "Speed", exact: true });
    await speed.fill("0.25");
    speed
      .element()
      .dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
      );
    await vi.waitFor(() => expect(savedShader(server).speed).toBe("0.25"));

    await page.getByRole("button", { name: "Shader type", exact: true }).click();
    await page.getByRole("option", { name: "Grain gradient", exact: true }).click();
    await vi.waitFor(() => expect(savedShader(server).type).toBe("grain-gradient"));
    // Colours carry over to the new type; mesh-gradient's own params do not.
    expect(JSON.parse(savedShader(server).params!)).toEqual({ colors: ["#ff0000", "#0000ff"] });
    await expect
      .element(page.getByRole("combobox", { name: "Shape", exact: true }))
      .toBeInTheDocument();
  });

  it("edits both offsets in one row and opens the type picker on the current type", async () => {
    await using canvas = await mount();
    const { server } = canvas;
    select([{ kind: "layer", frameId: "f1", layerId: "glow" }]);
    const offsetY = page.getByRole("textbox", { name: "Offset Y", exact: true });
    await expect
      .element(page.getByRole("textbox", { name: "Offset X", exact: true }))
      .toBeVisible();
    await offsetY.fill("0.5");
    offsetY
      .element()
      .dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
      );
    await vi.waitFor(() => expect(JSON.parse(savedShader(server).params!).offsetY).toBe(0.5));

    await page.getByRole("button", { name: "Shader type", exact: true }).click();
    const current = page.getByRole("option", { name: "Mesh gradient", exact: true });
    await vi.waitFor(() => expect(document.activeElement).toBe(current.element()));
    const list = page
      .getByRole("listbox", { name: "Shader type" })
      .element()
      .getBoundingClientRect();
    const option = current.element().getBoundingClientRect();
    expect(option.top).toBeGreaterThanOrEqual(list.top);
    expect(option.bottom).toBeLessThanOrEqual(list.bottom);
    // The grid is the picker's only scroller: nothing in it stretches the popover itself.
    const viewport = current.element().closest<HTMLElement>("[data-slot=popover-viewport]")!;
    expect(viewport.scrollHeight).toBeLessThanOrEqual(viewport.clientHeight);
  });

  it("inserts a shader behind the selected frame's content from the toolbar", async () => {
    await using canvas = await mount({ toolbar: true });
    const { server } = canvas;
    select([{ kind: "frame", frameId: "f1" }]);
    await page.getByRole("button", { name: "Insert shader", exact: true }).click();
    await vi.waitFor(() => expect(server.frame("f1").layers.roots).toHaveLength(2));
    const [first] = server.frame("f1").layers.roots;
    expect(savedShader(server, first)).toMatchObject({ type: "mesh-gradient" });
    await expect
      .element(page.getByRole("button", { name: "Shader type", exact: true }))
      .toBeInTheDocument();
  });
});
