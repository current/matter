import type { CanvasPage, CanvasStreamEvent } from "@t3tools/contracts/matterDesign/canvasLibrary";
import { expect, it } from "vite-plus/test";
import { answerCanvasRenderRequest } from "./canvasExport";
import { canEncodeCanvasVideo, exportCanvasVideo } from "./canvasVideoExport";

type RenderEvent = Extract<CanvasStreamEvent, { type: "render" }>;

const page: CanvasPage = {
  id: "page",
  title: "Page",
  viewport: { x: 0, y: 0, zoom: 1 },
  comments: [],
  frames: [
    {
      id: "card",
      title: "Card",
      x: 0,
      y: 0,
      width: 390,
      height: 320,
      revision: 1,
      style: "background:#ffffff;padding:16px",
      layers: {
        roots: ["card-box"],
        nodes: [
          {
            id: "card-box",
            type: "element",
            tag: "div",
            attributes: { style: "display:flex;flex-direction:column;gap:12px;padding:16px" },
            children: ["button", "hidden"],
          },
          {
            id: "button",
            type: "element",
            tag: "button",
            attributes: {
              style:
                "width:93px;height:40px;border:0;border-radius:8px;background-color:#174039;color:#ffffff",
            },
            children: ["label"],
          },
          { id: "label", type: "text", text: "Upgrade" },
          {
            id: "hidden",
            type: "element",
            tag: "div",
            attributes: { "data-hidden": "true", style: "width:10px;height:10px" },
            children: [],
          },
        ],
      },
    },
  ],
};

const request = (overrides: Partial<RenderEvent>): RenderEvent => ({
  type: "render",
  requestId: "render_test",
  workId: "work",
  pageId: "page",
  frameId: "card",
  maxSide: 1600,
  ...overrides,
});

async function pixels(png: string) {
  const bytes = Uint8Array.from(atob(png), (char) => char.charCodeAt(0));
  const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext("2d")!;
  context.drawImage(bitmap, 0, 0);
  const read = (x: number, y: number) =>
    Array.from(context.getImageData(x, y, 1, 1).data.slice(0, 3));
  return { width: bitmap.width, height: bitmap.height, read };
}

const near = (actual: number[], expected: number[]) =>
  actual.every((value, index) => Math.abs(value - expected[index]!) <= 3);

it("excludes hidden frames from whole-page screenshots and their bounds", async () => {
  const visible = page.frames[0]!;
  const result = await answerCanvasRenderRequest(
    request({ frameId: null }),
    { ...page, frames: [visible, { ...visible, id: "draft", hidden: true, x: 800 }] },
    [],
  );
  expect(result).toMatchObject({ width: visible.width + 64, height: visible.height + 64 });
});

it("caps a wide whole-page screenshot by its longest side", async () => {
  const wide = { ...page, frames: [{ ...page.frames[0]!, width: 4096, height: 100 }] };
  const result = await answerCanvasRenderRequest(
    request({ frameId: null, maxSide: 1600 }),
    wide,
    [],
  );
  expect(result).toMatchObject({ width: 1600, height: 63 });
});

it("measures layer boxes in frame pixels, off screen, skipping text and hidden layers", async () => {
  const result = await answerCanvasRenderRequest(
    request({ maxSide: 64, measure: { layerIds: ["button", "label", "hidden", "missing"] } }),
    page,
    [],
  );
  expect(result).toEqual({ layers: [{ id: "button", x: 32, y: 32, width: 93, height: 40 }] });
  expect(document.body.querySelector("[aria-hidden='true']")).toBeNull();
  const styled = await answerCanvasRenderRequest(
    request({ maxSide: 64, measure: { layerIds: ["button"], styles: true } }),
    page,
    [],
  );
  expect("layers" in styled && styled.layers[0]!.styles).toMatchObject({
    "background-color": "rgb(23, 64, 57)",
    "border-radius": "8px",
    width: "93px",
  });
});

it("crops a screenshot to one layer at the requested scale, within maxSide", async () => {
  const doubled = await answerCanvasRenderRequest(
    request({ layerId: "button", scale: 2 }),
    page,
    [],
  );
  if (!("png" in doubled)) throw new Error("expected an image");
  expect([doubled.width, doubled.height]).toEqual([186, 80]);
  const image = await pixels(doubled.png);
  expect([image.width, image.height]).toEqual([186, 80]);
  // The crop is the button itself: its fill at the centre.
  expect(near(image.read(20, 70), [23, 64, 57])).toBe(true);

  const single = await answerCanvasRenderRequest(
    request({ layerId: "button", scale: 1 }),
    page,
    [],
  );
  expect("png" in single && [single.width, single.height]).toEqual([93, 40]);
  const capped = await answerCanvasRenderRequest(
    request({ layerId: "button", scale: 2, maxSide: 64 }),
    page,
    [],
  );
  expect("png" in capped && [capped.width, capped.height]).toEqual([64, 28]);
  const frame = await answerCanvasRenderRequest(request({ scale: 1 }), page, []);
  expect("png" in frame && [frame.width, frame.height]).toEqual([390, 320]);

  await expect(answerCanvasRenderRequest(request({ layerId: "hidden" }), page, [])).rejects.toThrow(
    "hidden or empty",
  );
});

// A frame holding a 40×40 inline SVG icon at 20,20: a blue square drawn with currentColor.
const svgPage: CanvasPage = {
  ...page,
  frames: [
    {
      id: "card",
      title: "Card",
      x: 0,
      y: 0,
      width: 100,
      height: 80,
      revision: 1,
      style: "background:#ffffff;color:#0000ff",
      layers: {
        roots: ["icon"],
        nodes: [
          {
            id: "icon",
            type: "element",
            tag: "svg",
            attributes: {
              viewBox: "0 0 10 10",
              style: "position:absolute;left:20px;top:20px;width:40px;height:40px",
            },
            children: ["square"],
          },
          {
            id: "square",
            type: "element",
            tag: "path",
            attributes: { d: "M0 0h10v10H0z", fill: "currentColor" },
            children: [],
          },
        ],
      },
    },
  ],
};

it("renders inline SVG in screenshots, page images and measurements (pixel check)", async () => {
  // A frame screenshot rasterizes the SVG nested in the foreignObject.
  const frame = await answerCanvasRenderRequest(request({ scale: 1 }), svgPage, []);
  if (!("png" in frame)) throw new Error("expected an image");
  const whole = await pixels(frame.png);
  expect(near(whole.read(40, 40), [0, 0, 255])).toBe(true);
  expect(near(whole.read(10, 10), [255, 255, 255])).toBe(true);
  // Cropped to the SVG layer at scale 2.
  const crop = await answerCanvasRenderRequest(request({ layerId: "icon", scale: 2 }), svgPage, []);
  if (!("png" in crop)) throw new Error("expected an image");
  expect([crop.width, crop.height]).toEqual([80, 80]);
  expect(near((await pixels(crop.png)).read(40, 40), [0, 0, 255])).toBe(true);
  // The whole page.
  const all = await answerCanvasRenderRequest(request({ frameId: null }), svgPage, []);
  if (!("png" in all)) throw new Error("expected an image");
  const pageImage = await pixels(all.png);
  expect(
    near(
      pageImage.read(Math.round(pageImage.width / 2), Math.round(pageImage.height / 2)),
      [0, 0, 255],
    ),
  ).toBe(true);
  // Measuring reads the SVG's box and what its shapes are painted with.
  const measured = await answerCanvasRenderRequest(
    request({ measure: { layerIds: ["icon", "square"], styles: true } }),
    svgPage,
    [],
  );
  if (!("layers" in measured)) throw new Error("expected layers");
  expect(measured.layers.map(({ id, x, y, width, height }) => [id, x, y, width, height])).toEqual([
    ["icon", 20, 20, 40, 40],
    ["square", 20, 20, 40, 40],
  ]);
  expect(measured.layers[1]!.styles).toMatchObject({ fill: "rgb(0, 0, 255)" });
});

it("measures a frame's content height with an automatic height, past absolute layers too", async () => {
  const measured = await answerCanvasRenderRequest(
    request({ maxSide: 64, measure: { layerIds: [], contentHeight: true } }),
    page,
    [],
  );
  // Frame padding 16 + box padding 16 + button 40 + 16 + 16; the hidden layer takes no room.
  expect(measured).toEqual({ layers: [], contentHeight: 104 });

  const tall: CanvasPage = {
    ...page,
    frames: [
      {
        ...page.frames[0]!,
        layers: {
          roots: ["pin"],
          nodes: [
            {
              id: "pin",
              type: "element",
              tag: "div",
              attributes: { style: "position:absolute;top:500px;left:0;width:10px;height:40px" },
              children: [],
            },
          ],
        },
      },
    ],
  };
  const pinned = await answerCanvasRenderRequest(
    request({ maxSide: 64, measure: { layerIds: [], contentHeight: true } }),
    tall,
    [],
  );
  expect(pinned).toEqual({ layers: [], contentHeight: 540 });
});

/** Installs (or replaces) Chromium's HTML-in-Canvas draw call for one test. */
function stubDrawElementImage(
  draw: (this: CanvasRenderingContext2D, element: Element, x: number, y: number) => unknown,
): Disposable {
  const prototype = CanvasRenderingContext2D.prototype;
  const original = Object.getOwnPropertyDescriptor(prototype, "drawElementImage");
  Object.defineProperty(prototype, "drawElementImage", {
    value: draw,
    configurable: true,
    writable: true,
  });
  return {
    [Symbol.dispose]: () => {
      if (original) Object.defineProperty(prototype, "drawElementImage", original);
      else Reflect.deleteProperty(prototype, "drawElementImage");
    },
  };
}

async function jpegPixels(jpeg: string) {
  expect(atob(jpeg).slice(0, 2)).toBe("\xff\xd8");
  return pixels(jpeg);
}

it("answers an agent's JPEG request with a JPEG of the same size as the PNG", async () => {
  const frame = await answerCanvasRenderRequest(request({ format: "jpeg", scale: 1 }), page, []);
  if (!("jpeg" in frame)) throw new Error("expected a JPEG");
  expect([frame.width, frame.height]).toEqual([390, 320]);
  const image = await jpegPixels(frame.jpeg);
  expect([image.width, image.height]).toEqual([390, 320]);
  expect(near(image.read(45, 66), [23, 64, 57])).toBe(true);

  const crop = await answerCanvasRenderRequest(
    request({ format: "jpeg", layerId: "button", scale: 2 }),
    page,
    [],
  );
  expect("jpeg" in crop && [crop.width, crop.height]).toEqual([186, 80]);
  const all = await answerCanvasRenderRequest(request({ format: "jpeg", frameId: null }), page, []);
  expect("jpeg" in all && [all.width, all.height]).toEqual([390 + 64, 320 + 64]);
});

it("falls back to the SVG path when drawElementImage throws or paints nothing", async () => {
  for (const draw of [
    () => {
      throw new DOMException("No cached paint record for element.", "InvalidStateError");
    },
    () => undefined,
  ]) {
    using _api = stubDrawElementImage(draw);
    const frame = await answerCanvasRenderRequest(request({ format: "jpeg", scale: 1 }), page, []);
    if (!("jpeg" in frame)) throw new Error("expected a JPEG");
    expect(near((await jpegPixels(frame.jpeg)).read(45, 66), [23, 64, 57])).toBe(true);
    const crop = await answerCanvasRenderRequest(
      request({ format: "jpeg", layerId: "button", scale: 2 }),
      page,
      [],
    );
    expect("jpeg" in crop && [crop.width, crop.height]).toEqual([186, 80]);
    const all = await answerCanvasRenderRequest(
      request({ format: "jpeg", frameId: null }),
      page,
      [],
    );
    expect("jpeg" in all && all.width).toBe(390 + 64);
    expect(document.querySelector("canvas[layoutsubtree]")).toBeNull();
  }
});

it("screenshots through drawElementImage when it paints, on white, offset to the crop", async () => {
  const calls: Array<[number, number, boolean]> = [];
  using _api = stubDrawElementImage(function (element, x, y) {
    calls.push([x, y, element.parentElement?.hasAttribute("layoutsubtree") === true]);
    this.fillStyle = "#ff00ff";
    this.fillRect(0, 0, 10, 10);
  });
  const frame = await answerCanvasRenderRequest(request({ format: "jpeg", scale: 1 }), page, []);
  if (!("jpeg" in frame)) throw new Error("expected a JPEG");
  const image = await jpegPixels(frame.jpeg);
  expect([image.width, image.height]).toEqual([390, 320]);
  expect(near(image.read(4, 4), [255, 0, 255])).toBe(true);
  expect(near(image.read(200, 200), [255, 255, 255])).toBe(true);
  expect(calls.at(-1)).toEqual([-0, -0, true]);

  await answerCanvasRenderRequest(
    request({ format: "jpeg", layerId: "button", scale: 2 }),
    page,
    [],
  );
  expect(calls.at(-1)).toEqual([-64, -64, true]);
  // PNG requests (older servers) never take the element path.
  const before = calls.length;
  expect("png" in (await answerCanvasRenderRequest(request({ scale: 1 }), page, []))).toBe(true);
  expect(calls).toHaveLength(before);
  expect(document.querySelector("canvas[layoutsubtree]")).toBeNull();
});

it("answers an agent's export with full-size files: an image, a layer, an SVG and a PDF", async () => {
  const exportOf = (format: "png" | "webp" | "svg" | "pdf", scale: 1 | 2 | 3, layerId?: string) =>
    answerCanvasRenderRequest(
      request({
        export: {
          format,
          scale,
          targets: [{ frameId: "card", ...(layerId ? { layerId } : {}) }],
          title: "Card",
        },
      }),
      page,
      [],
    );
  const png = await exportOf("png", 3);
  if (!("file" in png)) throw new Error("expected a file");
  // maxSide caps screenshots, not exports.
  expect([png.mimeType, png.width, png.height]).toEqual(["image/png", 1170, 960]);
  const layer = await exportOf("webp", 2, "button");
  expect("file" in layer && [layer.mimeType, layer.width, layer.height]).toEqual([
    "image/webp",
    186,
    80,
  ]);
  const svg = await exportOf("svg", 1);
  if (!("file" in svg)) throw new Error("expected a file");
  const source = new TextDecoder().decode(Uint8Array.from(atob(svg.file), (c) => c.charCodeAt(0)));
  expect(source).toMatch(/^<svg[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  expect(source).toContain("<foreignObject");
  expect(source).toContain("Upgrade");
  const pdf = await answerCanvasRenderRequest(
    request({
      export: {
        format: "pdf",
        scale: 1,
        targets: [{ frameId: "card" }, { frameId: "card", layerId: "button" }],
      },
    }),
    page,
    [],
  );
  if (!("file" in pdf)) throw new Error("expected a file");
  expect([pdf.mimeType, pdf.pages]).toEqual(["application/pdf", 2]);
  expect(atob(pdf.file).slice(0, 5)).toBe("%PDF-");
});

it("screenshots a frame's motion paused at `time`, and the still design without it", async () => {
  const fading: CanvasPage = {
    ...page,
    frames: [
      {
        ...page.frames[0]!,
        width: 40,
        height: 40,
        style: "background:#ffffff",
        keyframes: [
          {
            name: "fade",
            steps: [
              { offsets: "0%", style: "opacity:0" },
              { offsets: "100%", style: "opacity:1" },
            ],
          },
        ],
        layers: {
          roots: ["box"],
          nodes: [
            {
              id: "box",
              type: "element",
              tag: "div",
              attributes: {
                style: "width:40px;height:40px;background:#ff0000;animation:fade 1s linear",
              },
              children: [],
            },
          ],
        },
      },
    ],
  };
  const shot = async (time?: number) => {
    const result = await answerCanvasRenderRequest(
      request({ scale: 1, ...(time === undefined ? {} : { time }) }),
      fading,
      [],
    );
    if (!("png" in result)) throw new Error("expected a PNG");
    return (await pixels(result.png)).read(20, 20);
  };
  expect(near(await shot(), [255, 0, 0])).toBe(true);
  expect(near(await shot(0), [255, 255, 255])).toBe(true);
  expect(near(await shot(500), [255, 128, 128])).toBe(true);
});

it.skipIf(!(await canEncodeCanvasVideo("webm")))(
  "paints a video through one reused drawElementImage canvas, then removes it",
  async () => {
    const hosts = new Set<Element>();
    let draws = 0;
    using _api = stubDrawElementImage(function (element) {
      hosts.add(element);
      draws++;
      this.fillStyle = "#ff00ff";
      this.fillRect(0, 0, 10, 10);
    });
    const frame = page.frames[0]!;
    const video = await exportCanvasVideo(
      { frame, layerId: null, rect: { x: 0, y: 0, width: frame.width, height: frame.height } },
      [],
      {
        format: "webm",
        size: { width: 40, height: 32 },
        durationMs: 250,
        fps: 24,
        background: "#fff",
      },
    );
    expect(video.frames).toBe(6);
    // One paint to check the API works, then one per frame, all of the same host.
    expect(draws).toBe(7);
    expect(hosts.size).toBe(1);
    expect(document.querySelector("canvas[layoutsubtree]")).toBeNull();
  },
);

const shaderPage: CanvasPage = {
  ...page,
  frames: [
    {
      ...page.frames[0]!,
      style: "background:#ffffff",
      layers: {
        roots: ["glow"],
        nodes: [
          {
            id: "glow",
            type: "element",
            tag: "matter-shader",
            attributes: {
              type: "mesh-gradient",
              params: '{"colors":["#ff0000"]}',
              style: "position:absolute;left:20px;top:20px;width:200px;height:120px",
            },
            children: [],
          },
        ],
      },
    },
  ],
};

it("paints shader layers as still frames in SVG screenshots and page images (pixel check)", async () => {
  const frame = await answerCanvasRenderRequest(request({ scale: 1 }), shaderPage, []);
  if (!("png" in frame)) throw new Error("expected a PNG");
  const image = await pixels(frame.png);
  expect(near(image.read(120, 80), [255, 0, 0])).toBe(true);
  expect(near(image.read(300, 250), [255, 255, 255])).toBe(true);
  const all = await answerCanvasRenderRequest(request({ frameId: null }), shaderPage, []);
  if (!("png" in all)) throw new Error("expected a PNG");
  expect(near((await pixels(all.png)).read(32 + 120, 32 + 80), [255, 0, 0])).toBe(true);
});

it("hands drawElementImage shader layers that already show their still frame", async () => {
  const surfaces: string[] = [];
  using _api = stubDrawElementImage(function (element) {
    const shader = element.shadowRoot?.querySelector("matter-shader");
    surfaces.push(
      shader?.querySelector<HTMLElement>("[data-matter-shader-surface]")?.style.backgroundImage ??
        "",
    );
    this.fillRect(0, 0, 1, 1);
  });
  await answerCanvasRenderRequest(request({ format: "jpeg", scale: 1 }), shaderPage, []);
  expect(surfaces).toHaveLength(1);
  expect(surfaces[0]).toMatch(/^url\("data:image\/png;base64,/);
});

it("paints shader layers at the moment a screenshot's `time` seeks the motion to", async () => {
  const surfaces: string[] = [];
  using _api = stubDrawElementImage(function (element) {
    const shader = element.shadowRoot?.querySelector("matter-shader");
    surfaces.push(
      shader?.querySelector<HTMLElement>("[data-matter-shader-surface]")?.style.backgroundImage ??
        "",
    );
    this.fillRect(0, 0, 1, 1);
  });
  const glow = shaderPage.frames[0]!.layers.nodes[0]!;
  if (glow.type !== "element") throw new Error("expected the shader layer");
  // Two colours, so the gradient moves (one colour paints the same red at every moment).
  const moving: CanvasPage = {
    ...shaderPage,
    frames: [
      {
        ...shaderPage.frames[0]!,
        layers: {
          roots: ["glow"],
          nodes: [
            {
              ...glow,
              attributes: { ...glow.attributes, params: '{"colors":["#ff0000","#0000ff"]}' },
            },
          ],
        },
      },
    ],
  };
  await answerCanvasRenderRequest(request({ format: "jpeg", scale: 1 }), moving, []);
  // frame + time × speed: a later moment of the same shader.
  await answerCanvasRenderRequest(request({ format: "jpeg", scale: 1, time: 800 }), moving, []);
  expect(surfaces).toHaveLength(2);
  expect(surfaces[1]).toMatch(/^url\("data:image\/png;base64,/);
  expect(surfaces[1]).not.toBe(surfaces[0]);
});
