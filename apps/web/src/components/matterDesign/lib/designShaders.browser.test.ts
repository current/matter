import type { DesignLayerTree } from "@t3tools/contracts/matterDesign/designCanvas";
import { DESIGN_SHADERS } from "@t3tools/shared/matterDesign/designCanvasShaders";
import { expect, it, vi } from "vite-plus/test";
import { attachDesignFrameRenderer, type DesignRenderContext } from "./designCanvas";
import { restDesignMotion, seekDesignMotion } from "./designMotion";
import {
  designShaderStillBlob,
  designShaderStillsSettled,
  renderDesignShaderStill,
} from "./designShaders";

const context: DesignRenderContext = { assetUrl: () => null, fonts: new Map() };
const shaderLayers = (count: number, params = '{"colors":["#ff0000","#0000ff"]}') =>
  ({
    roots: Array.from({ length: count }, (_, index) => `s${index}`),
    nodes: Array.from({ length: count }, (_, index) => ({
      id: `s${index}`,
      type: "element" as const,
      tag: "matter-shader",
      attributes: {
        type: "mesh-gradient",
        params,
        style: "width:40px;height:12px",
      },
      children: [],
    })),
  }) satisfies DesignLayerTree;

function mount(mode: "live" | "still" | "none", layers: DesignLayerTree) {
  const host = document.createElement("div");
  // Pinned in view: only shaders on screen run live.
  host.style.cssText = "position:fixed;left:0;top:0;width:200px;height:200px;";
  document.body.append(host);
  const renderer = attachDesignFrameRenderer(host.attachShadow({ mode: "open" }), {
    shaders: mode,
  });
  renderer.update({ layers }, context);
  return {
    renderer,
    [Symbol.dispose]: () => {
      renderer.dispose();
      host.remove();
    },
  };
}

const surfaceOf = (element: Element | null) =>
  element?.querySelector<HTMLElement>("[data-matter-shader-surface]") ?? null;

it("renders a deterministic still frame for the same spec", async () => {
  const source = {
    layer: { type: "mesh-gradient" as const, params: {}, speed: 1, frame: 1200 },
    assetUrl: () => null,
  };
  const first = await renderDesignShaderStill(source, 32, 24, 1);
  expect(first?.type).toBe("image/png");
  expect(await renderDesignShaderStill(source, 32, 24, 1)).toBe(first);
  // Painted, not blank: opaque pixels in more than one colour.
  const bitmap = await createImageBitmap(first!);
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const draw = canvas.getContext("2d")!;
  draw.drawImage(bitmap, 0, 0);
  const { data } = draw.getImageData(0, 0, bitmap.width, bitmap.height);
  const colors = new Set<number>();
  for (let index = 0; index < data.length; index += 4)
    if (data[index + 3] === 255)
      colors.add((data[index]! << 16) | (data[index + 1]! << 8) | data[index + 2]!);
  expect(colors.size).toBeGreaterThan(10);
});

it("waits for a filter's processed image, not the placeholder pixel it starts on", async () => {
  // A heatmap reads a shape's alpha; until the package has processed it, it draws only black.
  const shape = document.createElement("canvas");
  shape.width = 64;
  shape.height = 48;
  const draw = shape.getContext("2d")!;
  draw.beginPath();
  draw.arc(32, 24, 16, 0, Math.PI * 2);
  draw.fill();
  const still = await renderDesignShaderStill(
    {
      layer: { type: "heatmap", params: { image: "matter-asset:shape" }, speed: 0, frame: 0 },
      assetUrl: () => shape.toDataURL("image/png"),
    },
    32,
    24,
    1,
  );
  const bitmap = await createImageBitmap(still!);
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context2d = canvas.getContext("2d")!;
  context2d.drawImage(bitmap, 0, 0);
  const { data } = context2d.getImageData(0, 0, bitmap.width, bitmap.height);
  let lit = 0;
  for (let index = 0; index < data.length; index += 4)
    if (data[index]! + data[index + 1]! + data[index + 2]! > 60) lit += 1;
  expect(lit).toBeGreaterThan(10);
});

it("paints still frames for previews and settles before captures", async () => {
  using frame = mount("still", shaderLayers(1));
  const element = frame.renderer.element("s0") as HTMLElement;
  await designShaderStillsSettled(frame.renderer.root);
  expect(designShaderStillBlob(element)).not.toBeNull();
  expect(surfaceOf(element)?.style.backgroundImage).toMatch(/^url\("blob:/);
});

/** Shader surfaces the scheduler gave a live WebGL mount, rather than a still. */
const liveMounts = (root: HTMLElement) => root.querySelectorAll("[data-matter-shader-live]").length;

it("caps live WebGL mounts at eight and shows the rest as stills", async () => {
  using frame = mount("live", shaderLayers(10));
  await vi.waitFor(() => expect(liveMounts(frame.renderer.root)).toBe(8));
  const stills = [...frame.renderer.root.querySelectorAll<HTMLElement>("matter-shader")].filter(
    (element) => !element.querySelector("[data-matter-shader-live]"),
  );
  expect(stills).toHaveLength(2);
  for (const element of stills)
    expect(
      element.querySelector<HTMLElement>("[data-matter-shader-surface]")?.style.backgroundImage,
    ).not.toBe("");
});

it("draws a colour gradient without WebGL when measuring", () => {
  using frame = mount("none", shaderLayers(1));
  const surface = surfaceOf(frame.renderer.element("s0"));
  expect(surface?.style.backgroundImage).toContain("linear-gradient");
  expect(frame.renderer.root.querySelector("canvas")).toBeNull();
});

it("frees live mounts when a shader layer is removed", async () => {
  using frame = mount("live", shaderLayers(2));
  await vi.waitFor(() => expect(liveMounts(frame.renderer.root)).toBe(2));
  const kept = frame.renderer.element("s1");
  frame.renderer.update({ layers: { roots: ["s0"], nodes: shaderLayers(1).nodes } }, context);
  expect(kept?.isConnected).toBe(false);
  expect(kept?.querySelector("[data-matter-shader-live]")).toBeNull();
});

it("follows its frame's motion time: seeking moves the still and pauses a live mount there", async () => {
  using still = mount("still", shaderLayers(1, '{"colors":["#ff0000","#0000ff"]}'));
  const element = still.renderer.element("s0") as HTMLElement;
  await designShaderStillsSettled(still.renderer.root);
  const atRest = designShaderStillBlob(element);
  await seekDesignMotion(still.renderer.root, 800);
  const seeked = designShaderStillBlob(element);
  expect(seeked).not.toBeNull();
  expect(seeked).not.toBe(atRest);
  restDesignMotion(still.renderer.root);
  await designShaderStillsSettled(still.renderer.root);
  expect(designShaderStillBlob(element)).toBe(atRest);

  using live = mount("live", shaderLayers(1));
  await vi.waitFor(() => expect(liveMounts(live.renderer.root)).toBe(1));
  type Mount = { getCurrentFrame: () => number };
  const host = () =>
    live.renderer.root.querySelector<HTMLElement & { paperShaderMount?: Mount }>(
      "[data-paper-shader]",
    );
  await vi.waitFor(() => expect(host()?.paperShaderMount).toBeDefined());
  await seekDesignMotion(live.renderer.root, 500);
  expect(host()!.paperShaderMount!.getCurrentFrame()).toBe(
    500 * DESIGN_SHADERS["mesh-gradient"].speed,
  );
});
