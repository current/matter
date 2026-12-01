import "../../../index.css";

import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { act } from "../../../../test/render";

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
  mounted,
  resetCanvasStores,
  select,
  serveCanvas,
  workOf,
} from "./canvasEditorTestHarness";

const f1 = frameOf(
  "f1",
  [
    element(
      "card",
      "position:absolute;left:20px;top:20px;width:200px;height:100px;background-image:linear-gradient(90deg, #000000 0%, #ffffff 100%)",
    ),
  ],
  ["card"],
);
const work = () => workOf([f1]);

function savedImage(server: ReturnType<typeof serveCanvas>) {
  const node = server.frame("f1").layers.nodes.find((item) => item.id === "card");
  const style = node?.type === "element" ? (node.attributes.style ?? "") : "";
  return /background-image:\s*([^;]+)/.exec(style)?.[1]?.trim() ?? "";
}

function pointer(target: EventTarget, type: string, x: number, y: number, init = {}) {
  target.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      composed: true,
      isPrimary: true,
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      buttons: type === "pointerup" ? 0 : 1,
      clientX: x,
      clientY: y,
      ...init,
    }),
  );
}

const centre = (target: Element) => {
  const box = target.getBoundingClientRect();
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
};

const handle = (name: string) =>
  document.querySelector<HTMLElement>(`[data-canvas-gradient-handle="${name}"]`);

async function mount() {
  await page.viewport(1200, 900);
  resetCanvasStores();
  localStorage.clear();
  for (const mock of Object.values(native.canvas)) mock.mockReset();
  native.canvas.fontCatalog.mockResolvedValue({ families: [], available: true });
  native.canvas.getAsset.mockRejectedValue(new Error("no assets in this test"));
  const server = serveCanvas(native, work());
  const canvas = await mountCanvas(work(), { inspector: true });
  return {
    server,
    ...canvas,
    [Symbol.asyncDispose]: async () => {
      select([]);
      await canvas.screen.unmount();
    },
  };
}

async function dragFrom(target: Element, to: { x: number; y: number }, init = {}) {
  const from = centre(target);
  pointer(target, "pointerdown", from.x, from.y, init);
  await act(() => {});
  for (const step of [0.25, 0.5, 1]) {
    pointer(
      document.body,
      "pointermove",
      from.x + (to.x - from.x) * step,
      from.y + (to.y - from.y) * step,
      init,
    );
    await act(() => {});
  }
  pointer(document.body, "pointerup", to.x, to.y, init);
  await act(() => {});
}

describe("gradient handles", () => {
  it("shows while the fill's editor is open and drags through its commit and undo", async () => {
    await using canvas = await mount();
    const { server } = canvas;
    select([{ kind: "layer", frameId: "f1", layerId: "card" }]);
    expect(handle("end")).toBeNull();
    await page.getByRole("button", { name: "Edit Linear fill" }).click();
    await vi.waitFor(() => expect(handle("end")).toBeTruthy());
    const start = centre(handle("start")!);
    const end = centre(handle("end")!);
    // The ends sit on the layer's left and right edges, mid-height.
    const card = canvas.layer("card")!.getBoundingClientRect();
    expect(start.x).toBeCloseTo(card.left, 0);
    expect(end.x).toBeCloseTo(card.right, 0);

    // Drag the end to the middle: the gradient now ends halfway.
    await dragFrom(handle("end")!, { x: (start.x + end.x) / 2, y: end.y });
    await vi.waitFor(() =>
      expect(savedImage(server)).toBe("linear-gradient(90deg, #000000 0%, #FFFFFF 50%)"),
    );
    // The editor stays open: its handles are still there.
    await expect.element(page.getByRole("dialog")).toBeVisible();
    expect(handle("end")).toBeTruthy();

    await mounted.editor!.undo();
    await vi.waitFor(() =>
      expect(savedImage(server)).toBe("linear-gradient(90deg, #000000 0%, #ffffff 100%)"),
    );
  });

  it("adds a stop with a press on the line and removes one dragged off it", async () => {
    await using canvas = await mount();
    const { server } = canvas;
    select([{ kind: "layer", frameId: "f1", layerId: "card" }]);
    await page.getByRole("button", { name: "Edit Linear fill" }).click();
    await vi.waitFor(() => expect(handle("end")).toBeTruthy());
    const start = centre(handle("start")!);
    const end = centre(handle("end")!);
    const line = document.querySelector("[data-canvas-gradient-handles] line.cursor-copy")!;
    const quarter = { x: start.x + (end.x - start.x) / 4, y: start.y };
    pointer(line, "pointerdown", quarter.x, quarter.y);
    await act(() => {});
    pointer(document.body, "pointerup", quarter.x, quarter.y);
    await vi.waitFor(() =>
      expect(savedImage(server)).toBe(
        "linear-gradient(90deg, #000000 0%, #404040 25%, #FFFFFF 100%)",
      ),
    );
    const stop = await vi.waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-canvas-gradient-stop="1"]');
      expect(found).toBeTruthy();
      return found!;
    });
    await dragFrom(stop, { x: quarter.x, y: quarter.y + 120 });
    await vi.waitFor(() =>
      expect(savedImage(server)).toBe("linear-gradient(90deg, #000000 0%, #FFFFFF 100%)"),
    );
  });

  it("snaps the angle to 15° with Shift", async () => {
    await using canvas = await mount();
    const { server } = canvas;
    select([{ kind: "layer", frameId: "f1", layerId: "card" }]);
    await page.getByRole("button", { name: "Edit Linear fill" }).click();
    await vi.waitFor(() => expect(handle("end")).toBeTruthy());
    const end = centre(handle("end")!);
    // A few degrees off horizontal (and away from the layer's edges and centre).
    await dragFrom(handle("end")!, { x: end.x - 60, y: end.y + 12 }, { shiftKey: true });
    await vi.waitFor(() => expect(savedImage(server)).toMatch(/^linear-gradient\(90deg, /));
  });
});
