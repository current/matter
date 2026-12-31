import {
  CANVAS_MEASURE_MAX_STYLED_LAYERS,
  CANVAS_VIDEO_MAX_BASE64,
  type CanvasExportEntry,
  type CanvasExportFormat,
  type CanvasMeasuredLayer,
  type CanvasPage,
  type CanvasStreamEvent,
  type CanvasSubmitRenderInput,
  type CanvasVideoFormat,
  type CanvasWork,
} from "@t3tools/contracts/matterDesign/canvasLibrary";
import type { DesignFrame } from "@t3tools/contracts/matterDesign/designCanvas";
import { DESIGN_LAYER_ATTRIBUTE } from "@t3tools/shared/matterDesign/designCanvasLayers";

import {
  PDF_QUALITY_SETTINGS,
  exportOutputSize,
  evenVideoSize,
  exportScaleFactor,
  videoOutputSize,
  type CanvasExportQuality,
} from "./canvasExportSettings";
import {
  canDrawCanvasElements,
  drawCanvasFrameElement,
  renderFrameShaderStills,
} from "./canvasElementCapture";
import {
  attachDesignFrameRenderer,
  authoredDesignFontName,
  blobToBase64,
  buildDesignFrameExport,
  designFontFamily,
  exportRenderContext,
  registerDesignFont,
  rewriteDesignFontFamily,
  type LoadedCanvasAsset,
} from "./designCanvas";
import { designFrameAtWidth } from "./designBreakpoints";

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
/** The canvas colour behind frames when a page sets none. */
const DEFAULT_PAGE_COLOR = "#f5f5f4";
const PAGE_PADDING = 32;
const MAX_PAGE_SIDE = 8192;
const MAX_PAGE_PIXELS = 16_000_000;
const MAX_PDF_PIXELS = 64_000_000;
const MAX_PDF_SIDE_POINTS = 14_400;

interface PageBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

function pageBounds(frames: CanvasPage["frames"]): PageBounds {
  if (frames.length === 0) return { x: 0, y: 0, width: 800, height: 600 };
  const x = Math.min(...frames.map((frame) => frame.x)) - PAGE_PADDING;
  const y = Math.min(...frames.map((frame) => frame.y)) - PAGE_PADDING;
  const right = Math.max(...frames.map((frame) => frame.x + frame.width)) + PAGE_PADDING;
  const bottom = Math.max(...frames.map((frame) => frame.y + frame.height)) + PAGE_PADDING;
  return { x, y, width: right - x, height: bottom - y };
}

function createSvg(width: number, height: number): SVGSVGElement {
  const svg = document.createElementNS(SVG_NAMESPACE, "svg");
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(height));
  return svg;
}

function addForeignObject(svg: SVGSVGElement, bounds: PageBounds, content: HTMLElement): void {
  const foreignObject = document.createElementNS(SVG_NAMESPACE, "foreignObject");
  foreignObject.setAttribute("x", String(bounds.x));
  foreignObject.setAttribute("y", String(bounds.y));
  foreignObject.setAttribute("width", String(bounds.width));
  foreignObject.setAttribute("height", String(bounds.height));
  foreignObject.append(content);
  svg.append(foreignObject);
}

/** SVG image contexts keep design markup isolated, including CSS resource references. */
async function decodeSvg(svg: SVGSVGElement): Promise<HTMLImageElement> {
  const source = new XMLSerializer().serializeToString(svg);
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(source)}`;
  try {
    await image.decode();
    return image;
  } catch (cause) {
    image.removeAttribute("src");
    throw new Error("Canvas export could not render an image.", { cause });
  }
}

async function renderFrameImage(
  frame: CanvasPage["frames"][number],
  assets: readonly LoadedCanvasAsset[],
  time: number | undefined,
): Promise<HTMLImageElement> {
  // Each frame gets its own SVG viewport, so viewport units and fonts stay scoped to it.
  const svg = createSvg(frame.width, frame.height);
  addForeignObject(
    svg,
    { x: 0, y: 0, width: frame.width, height: frame.height },
    buildDesignFrameExport(frame, assets, {
      time,
      shaderStills: await renderFrameShaderStills(frame, assets, time),
    }),
  );
  return decodeSvg(svg);
}

type ScreenshotType = "image/png" | "image/jpeg";

async function encodeImage(
  canvas: HTMLCanvasElement,
  type: ScreenshotType = "image/png",
): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Canvas export could not encode the image."));
      },
      type,
      type === "image/jpeg" ? IMAGE_QUALITY : undefined,
    );
  });
}

/** A frame's on-canvas scale: up to `maxSide` pixels on its longer side, at most `maxScale`. */
const frameScale = (frame: CanvasPage["frames"][number], maxSide: number, maxScale = 2) =>
  Math.min(maxScale, maxSide / Math.max(frame.width, frame.height));

/** One frame for an agent screenshot through the SVG path. */
async function exportCanvasFrameImage(
  frame: CanvasPage["frames"][number],
  assets: readonly LoadedCanvasAsset[],
  maxSide: number,
  maxScale: number | undefined,
  type: ScreenshotType,
  time: number | undefined,
): Promise<Blob> {
  const scale = frameScale(frame, maxSide, maxScale);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(frame.width * scale));
  canvas.height = Math.max(1, Math.round(frame.height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas export is unavailable in this browser.");
  const image = await renderFrameImage(frame, assets, time);
  try {
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await encodeImage(canvas, type);
  } finally {
    image.removeAttribute("src");
    canvas.width = 0;
    canvas.height = 0;
  }
}

/** Frame painters for a page image: the SVG path, or HTML-in-Canvas for agent screenshots. */
type FramePainter = (
  frame: CanvasPage["frames"][number],
  scale: number,
) => Promise<{ image: CanvasImageSource; release: () => void }>;

const svgFramePainter =
  (assets: readonly LoadedCanvasAsset[], time?: number): FramePainter =>
  async (frame) => {
    const image = await renderFrameImage(frame, assets, time);
    return { image, release: () => image.removeAttribute("src") };
  };

const elementFramePainter =
  (assets: readonly LoadedCanvasAsset[], time: number | undefined): FramePainter =>
  async (frame, scale) => {
    const rect = { x: 0, y: 0, width: frame.width, height: frame.height };
    const image = await drawCanvasFrameElement(frame, assets, rect, scale, { time });
    return {
      image,
      release: () => {
        image.width = 0;
        image.height = 0;
      },
    };
  };

async function pageImage(
  page: CanvasPage,
  assets: readonly LoadedCanvasAsset[],
  maxPixels: number,
  maxSide = MAX_PAGE_SIDE,
  {
    type = "image/png",
    paint = svgFramePainter(assets),
  }: {
    type?: ScreenshotType;
    paint?: FramePainter;
  } = {},
): Promise<{ blob: Blob; bounds: PageBounds }> {
  const frames = page.frames.filter((frame) => frame.hidden !== true);
  const bounds = pageBounds(frames);
  const scale = Math.min(
    1,
    Math.min(MAX_PAGE_SIDE, maxSide) / Math.max(bounds.width, bounds.height),
    Math.sqrt(maxPixels / (bounds.width * bounds.height)),
  );
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.floor(bounds.width * scale));
  canvas.height = Math.max(1, Math.floor(bounds.height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas export is unavailable in this browser.");
  try {
    context.fillStyle = DEFAULT_PAGE_COLOR;
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.setTransform(scale, 0, 0, scale, -bounds.x * scale, -bounds.y * scale);
    for (const frame of frames) {
      const { image, release } = await paint(frame, scale);
      try {
        context.fillStyle = "#ffffff";
        context.fillRect(frame.x, frame.y, frame.width, frame.height);
        context.drawImage(image, frame.x, frame.y, frame.width, frame.height);
      } finally {
        release();
      }
    }
    return { blob: await encodeImage(canvas, type), bounds };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

export async function exportCanvasPagePng(
  page: CanvasPage,
  assets: readonly LoadedCanvasAsset[] = [],
  maxPixels = MAX_PAGE_PIXELS,
): Promise<Blob> {
  return (await pageImage(page, assets, maxPixels)).blob;
}

/** PDF pages contain the same raster composition as PNG, in saved page order. */
export async function exportCanvasWorkPdf(
  work: CanvasWork,
  assets: readonly LoadedCanvasAsset[],
): Promise<Blob> {
  const pages = work.pages;
  const { PDFDocument } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  pdf.setTitle(work.title);
  const maxPixels = Math.min(MAX_PAGE_PIXELS, Math.floor(MAX_PDF_PIXELS / pages.length));
  for (const page of pages) {
    const { blob: png, bounds } = await pageImage(page, assets, maxPixels);
    const image = await pdf.embedPng(await png.arrayBuffer());
    const pointsPerPixel = Math.min(
      0.75,
      MAX_PDF_SIDE_POINTS / bounds.width,
      MAX_PDF_SIDE_POINTS / bounds.height,
    );
    const width = bounds.width * pointsPerPixel;
    const height = bounds.height * pointsPerPixel;
    const output = pdf.addPage([width, height]);
    output.drawImage(image, { x: 0, y: 0, width, height });
  }
  const bytes = await pdf.save();
  return new Blob([new Uint8Array(bytes)], { type: "application/pdf" });
}

/** A frame, or one of its layers at its rectangle in frame pixels. */
export type CanvasExportTarget = {
  frame: Pick<DesignFrame, "layers" | "style" | "keyframes" | "breakpoints" | "width" | "height">;
  layerId: string | null;
  rect: { x: number; y: number; width: number; height: number };
};
export type CanvasImageFormat = Exclude<CanvasExportFormat, "pdf" | CanvasVideoFormat>;

const IMAGE_TYPES: Record<CanvasImageFormat, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  webp: "image/webp",
  avif: "image/avif",
};
/** JPG, WebP and AVIF are encoded at quality 0.9. */
const IMAGE_QUALITY = 0.9;

function createCanvas(width: number, height: number, colorSpace: PredefinedColorSpace) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { colorSpace });
  if (!context) throw new Error("Canvas export is unavailable in this browser.");
  return { canvas, context };
}

/** The target as a self-contained SVG whose view box crops to its rectangle; `time` pauses its motion there. */
async function targetSvg(
  target: CanvasExportTarget,
  assets: readonly LoadedCanvasAsset[],
  width: number,
  height: number,
  time?: number,
) {
  const { rect, frame } = target;
  const shaderStills = await renderFrameShaderStills(frame, assets, time);
  const svg = createSvg(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)));
  svg.setAttribute("viewBox", `${rect.x} ${rect.y} ${rect.width} ${rect.height}`);
  svg.setAttribute("preserveAspectRatio", "none");
  addForeignObject(
    svg,
    { x: 0, y: 0, width: frame.width, height: frame.height },
    buildDesignFrameExport(frame, assets, {
      isolateLayerId: target.layerId ?? undefined,
      time,
      shaderStills,
    }),
  );
  return svg;
}

/**
 * The SVG view box crops to the target, so the browser rasterizes it at the output size. With
 * `time`, the frame's motion shows paused at that moment.
 */
export async function drawTarget(
  context: CanvasRenderingContext2D,
  target: CanvasExportTarget,
  assets: readonly LoadedCanvasAsset[],
  box: { x: number; y: number; width: number; height: number },
  time?: number,
) {
  const image = await decodeSvg(await targetSvg(target, assets, box.width, box.height, time));
  try {
    context.drawImage(image, box.x, box.y, box.width, box.height);
  } finally {
    image.removeAttribute("src");
  }
}

/**
 * Exports render on a Display P3 canvas, so the files carry a P3 profile. Nothing is
 * painted behind the node; only JPG, which has no alpha, gets a white background.
 */
async function renderTarget(
  target: CanvasExportTarget,
  assets: readonly LoadedCanvasAsset[],
  scale: string,
  background: string | null,
  colorSpace: PredefinedColorSpace = "display-p3",
): Promise<HTMLCanvasElement> {
  const { width, height } = exportOutputSize(target.rect, scale);
  const { canvas, context } = createCanvas(width, height, colorSpace);
  if (background) {
    context.fillStyle = background;
    context.fillRect(0, 0, width, height);
  }
  await drawTarget(context, target, assets, { x: 0, y: 0, width, height });
  return canvas;
}

async function encode(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  try {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
    // Browsers fall back to PNG for types they cannot encode; never save that under another name.
    if (!blob || blob.type !== type)
      throw new Error(`This browser cannot encode ${type.replace("image/", "").toUpperCase()}.`);
    return blob;
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

let avifSupport: Promise<boolean> | null = null;

/** Chromium has no AVIF encoder; the format menu offers AVIF only where one exists. */
export function canEncodeAvif(): Promise<boolean> {
  avifSupport ??= new Promise<boolean>((resolve) => {
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 1;
      canvas.height = 1;
      canvas.toBlob((blob) => resolve(blob?.type === "image/avif"), "image/avif");
    } catch {
      resolve(false);
    }
  });
  return avifSupport;
}

/** One image (or, for MP4 and WebM, a video of its motion) of a frame or layer, per export row. */
export async function exportCanvasTarget(
  target: CanvasExportTarget,
  assets: readonly LoadedCanvasAsset[],
  scale: string,
  format: Exclude<CanvasExportFormat, "pdf">,
  /** Video rows: the row's length and frame rate, and the page colour an MP4 is painted on. */
  video: {
    durationMs?: number | undefined;
    fps?: CanvasExportEntry["fps"];
    pageColor?: string | undefined;
  } = {},
): Promise<Blob> {
  if (format === "mp4" || format === "webm") {
    const { exportTrackedCanvasVideo } = await import("./canvasVideoExport");
    return exportTrackedCanvasVideo(target, assets, {
      format,
      size: videoOutputSize(target.rect, scale),
      durationMs: video.durationMs,
      fps: video.fps,
      background: video.pageColor ?? DEFAULT_PAGE_COLOR,
    });
  }
  const canvas = await renderTarget(target, assets, scale, format === "jpg" ? "#ffffff" : null);
  return encode(canvas, IMAGE_TYPES[format], format === "png" ? undefined : IMAGE_QUALITY);
}

/**
 * Copy as PNG: one image at `factor`, or several nodes composited onto one sRGB
 * canvas the size of their combined bounds, with transparent gaps.
 */
export async function exportCanvasComposite(
  targets: readonly { target: CanvasExportTarget; origin: { x: number; y: number } }[],
  assets: readonly LoadedCanvasAsset[],
  factor: number,
): Promise<Blob> {
  const left = Math.min(...targets.map((item) => item.origin.x));
  const top = Math.min(...targets.map((item) => item.origin.y));
  const right = Math.max(...targets.map((item) => item.origin.x + item.target.rect.width));
  const bottom = Math.max(...targets.map((item) => item.origin.y + item.target.rect.height));
  const scale = Math.min(
    factor,
    exportScaleFactor({ width: right - left, height: bottom - top }, `${factor}x`),
  );
  const { canvas, context } = createCanvas(
    Math.max(1, Math.round((right - left) * scale)),
    Math.max(1, Math.round((bottom - top) * scale)),
    "srgb",
  );
  for (const { target, origin } of targets)
    await drawTarget(context, target, assets, {
      x: (origin.x - left) * scale,
      y: (origin.y - top) * scale,
      width: target.rect.width * scale,
      height: target.rect.height * scale,
    });
  return encode(canvas, "image/png");
}

/**
 * One PDF page per target, each the size of its node (96 px per inch). Pages are raster
 * images: High is lossless at 2x, Medium and Low are JPEG at 1.5x and 1x, so the
 * quality levels recompress images.
 */
export async function exportCanvasTargetsPdf(
  targets: readonly CanvasExportTarget[],
  assets: readonly LoadedCanvasAsset[],
  quality: CanvasExportQuality,
  title: string,
): Promise<Blob> {
  const { PDFDocument } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  pdf.setTitle(title);
  const settings = PDF_QUALITY_SETTINGS[quality];
  for (const target of targets) {
    // PDF images are sRGB; a P3 page would shift colours in viewers that ignore the profile.
    const canvas = await renderTarget(
      target,
      assets,
      `${settings.scale}x`,
      settings.jpegQuality === null ? null : "#ffffff",
      "srgb",
    );
    const bytes = await (
      settings.jpegQuality === null
        ? encode(canvas, "image/png")
        : encode(canvas, "image/jpeg", settings.jpegQuality)
    ).then((blob) => blob.arrayBuffer());
    const image =
      settings.jpegQuality === null ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);
    const width = target.rect.width * 0.75;
    const height = target.rect.height * 0.75;
    pdf.addPage([width, height]).drawImage(image, { x: 0, y: 0, width, height });
  }
  const bytes = await pdf.save();
  return new Blob([new Uint8Array(bytes)], { type: "application/pdf" });
}

/** A region of a frame (a layer's box) with the frame painted around it, on white. */
async function exportCanvasRegionImage(
  frame: CanvasExportTarget["frame"],
  assets: readonly LoadedCanvasAsset[],
  rect: CanvasExportTarget["rect"],
  factor: number,
  type: ScreenshotType,
  time: number | undefined,
): Promise<Blob> {
  const width = Math.max(1, Math.round(rect.width * factor));
  const height = Math.max(1, Math.round(rect.height * factor));
  const { canvas, context } = createCanvas(width, height, "srgb");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  await drawTarget(
    context,
    { frame, layerId: null, rect },
    assets,
    { x: 0, y: 0, width, height },
    time,
  );
  return encode(canvas, type, type === "image/jpeg" ? IMAGE_QUALITY : undefined);
}

/**
 * A JPEG screenshot through HTML-in-Canvas, which paints what the user sees (`backdrop-filter`
 * included), on white. Null (API missing, failure, timeout) sends the caller to the SVG path.
 */
async function elementJpeg(
  frame: CanvasExportTarget["frame"],
  assets: readonly LoadedCanvasAsset[],
  rect: CanvasExportTarget["rect"],
  factor: number,
  time: number | undefined,
): Promise<Blob | null> {
  if (!canDrawCanvasElements()) return null;
  try {
    const canvas = await drawCanvasFrameElement(frame, assets, rect, factor, { time });
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.globalCompositeOperation = "destination-over";
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    return await encode(canvas, "image/jpeg", IMAGE_QUALITY);
  } catch {
    return null;
  }
}

async function pageScreenshot(
  page: CanvasPage,
  assets: readonly LoadedCanvasAsset[],
  maxSide: number,
  type: ScreenshotType,
  time: number | undefined,
): Promise<Blob> {
  const render = (paint: FramePainter) =>
    pageImage(page, assets, maxSide * maxSide, maxSide, { type, paint });
  if (type === "image/jpeg" && canDrawCanvasElements()) {
    try {
      return (await render(elementFramePainter(assets, time))).blob;
    } catch {
      /* Falls back to the SVG path below. */
    }
  }
  return (await render(svgFramePainter(assets, time))).blob;
}

/** Computed properties a styles read reports: layout, spacing, type, color, border, effects. */
const MEASURED_STYLES = [
  "display",
  "position",
  "top",
  "right",
  "bottom",
  "left",
  "z-index",
  "width",
  "height",
  "min-width",
  "max-width",
  "min-height",
  "max-height",
  "box-sizing",
  "margin",
  "padding",
  "flex-direction",
  "flex-wrap",
  "justify-content",
  "align-items",
  "align-self",
  "flex-grow",
  "flex-shrink",
  "flex-basis",
  "gap",
  "grid-template-columns",
  "grid-template-rows",
  "overflow",
  "color",
  "background-color",
  "background-image",
  "opacity",
  "border-width",
  "border-style",
  "border-color",
  "border-radius",
  "box-shadow",
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "line-height",
  "letter-spacing",
  "text-align",
  "text-transform",
  "text-decoration-line",
  "white-space",
  "transform",
  "filter",
] as const;

const round = (value: number) => Math.round(value * 100) / 100;

/** What an inline SVG's shapes are painted with, read on top of the box properties. */
const SVG_MEASURED_STYLES = ["fill", "stroke", "stroke-width"] as const;

/** Computed values as a design would write them: its own font names, no image bytes. */
function readComputedStyles(element: Element): Record<string, string> {
  const computed = getComputedStyle(element);
  const styles: Record<string, string> = {};
  const properties =
    element instanceof SVGElement ? [...MEASURED_STYLES, ...SVG_MEASURED_STYLES] : MEASURED_STYLES;
  for (const property of properties) {
    const raw = computed.getPropertyValue(property);
    const value = (
      property === "font-family" ? rewriteDesignFontFamily(raw, authoredDesignFontName) : raw
    )
      .replace(/url\((?:"[^"]*"|'[^']*'|[^)]*)\)/g, "url(…)")
      .trim();
    if (value) styles[property] = value.slice(0, 2000);
  }
  return styles;
}

/**
 * Lays a frame out off screen through the canvas renderer, with the work's fonts and
 * images, and measures its element layers in frame pixels: every element layer, or the
 * listed ones. Hidden layers (no box) are left out.
 */
async function measureCanvasFrameLayers(
  frame: CanvasExportTarget["frame"],
  assets: readonly LoadedCanvasAsset[],
  layerIds: readonly string[] | null,
  options: { styles?: boolean; contentHeight?: boolean } = {},
): Promise<{ layers: CanvasMeasuredLayer[]; contentHeight?: number }> {
  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  // Inline styles win over the frame sheet's :host rule; the box keeps the frame's size, or
  // for a content height only its width (size containment would collapse an automatic height).
  host.style.cssText = `position:fixed;left:-${frame.width + 10_000}px;top:0;width:${frame.width}px;${options.contentHeight ? "height:auto;contain:layout paint style;container-type:inline-size;" : `height:${frame.height}px;`}visibility:hidden;pointer-events:none;`;
  const renderer = attachDesignFrameRenderer(host.attachShadow({ mode: "open" }));
  // Fonts register in the document (as an open canvas does); images inline as data URLs.
  const { context } = exportRenderContext(assets);
  for (const asset of assets)
    if (asset.mimeType === "font/woff2")
      registerDesignFont(asset, context.fonts.get(designFontFamily(asset).toLowerCase())!);
  document.body.append(host);
  try {
    renderer.update(frame, context);
    await document.fonts.ready;
    await Promise.all(
      [...renderer.root.querySelectorAll("img")].map((image) => image.decode().catch(() => {})),
    );
    const origin = renderer.root.getBoundingClientRect();
    const ids =
      layerIds ?? frame.layers.nodes.flatMap((node) => (node.type === "element" ? [node.id] : []));
    const styled = options.styles ? new Set(ids.slice(0, CANVAS_MEASURE_MAX_STYLED_LAYERS)) : null;
    const layers = ids.flatMap((id): CanvasMeasuredLayer[] => {
      const element = renderer.element(id);
      if (!element || element.getClientRects().length === 0) return [];
      const box = element.getBoundingClientRect();
      return [
        {
          id,
          x: round(box.left - origin.left),
          y: round(box.top - origin.top),
          width: round(box.width),
          height: round(box.height),
          ...(styled?.has(id) ? { styles: readComputedStyles(element) } : {}),
        },
      ];
    });
    return options.contentHeight
      ? { layers, contentHeight: frameContentHeight(renderer.root) }
      : { layers };
  } finally {
    host.remove();
  }
}

/**
 * The frame root's height laid out with an automatic height, or more where an absolutely
 * positioned layer reaches past it (those do not stretch their parent).
 */
function frameContentHeight(root: HTMLElement): number {
  const origin = root.getBoundingClientRect();
  let bottom = origin.height;
  for (const element of root.querySelectorAll(`[${DESIGN_LAYER_ATTRIBUTE}]`)) {
    if (!/^(?:absolute|fixed)$/.test(getComputedStyle(element).position)) continue;
    if (element.getClientRects().length === 0) continue;
    bottom = Math.max(bottom, element.getBoundingClientRect().bottom - origin.top);
  }
  return round(bottom);
}

type RenderRequest = Extract<CanvasStreamEvent, { type: "render" }>;

/**
 * An agent's export: full-size files through the same exporter as the user's export rows. A
 * layer is cropped to its laid-out box; a PDF gets one lossless page per target, in order.
 */
async function answerCanvasExport(
  request: NonNullable<RenderRequest["export"]>,
  page: CanvasPage,
  assets: readonly LoadedCanvasAsset[],
): Promise<CanvasSubmitRenderInput["result"]> {
  const targets: CanvasExportTarget[] = [];
  for (const { frameId, layerId } of request.targets) {
    const frame = page.frames.find((item) => item.id === frameId);
    if (!frame) throw new Error(`frame ${frameId} not found`);
    if (layerId === undefined) {
      targets.push({
        frame,
        layerId: null,
        rect: { x: 0, y: 0, width: frame.width, height: frame.height },
      });
      continue;
    }
    const [box] = (await measureCanvasFrameLayers(frame, assets, [layerId])).layers;
    if (!box || box.width < 1 || box.height < 1)
      throw new Error(`layer ${layerId} is hidden or empty`);
    targets.push({
      frame,
      layerId,
      rect: { x: box.x, y: box.y, width: box.width, height: box.height },
    });
  }
  const [first] = targets;
  if (!first) throw new Error("nothing to export");
  if (request.format === "pdf") {
    const blob = await exportCanvasTargetsPdf(targets, assets, "high", request.title ?? "Export");
    return {
      file: await blobToBase64(blob),
      mimeType: "application/pdf",
      width: Math.round(first.rect.width),
      height: Math.round(first.rect.height),
      pages: targets.length,
    };
  }
  if (request.format === "svg") {
    const svg = await targetSvg(first, assets, first.rect.width, first.rect.height);
    const source = new XMLSerializer().serializeToString(svg);
    return {
      file: await blobToBase64(new Blob([source], { type: "image/svg+xml" })),
      mimeType: "image/svg+xml",
      width: Math.round(first.rect.width),
      height: Math.round(first.rect.height),
    };
  }
  const blob = await exportCanvasTarget(first, assets, `${request.scale}x`, request.format);
  const bitmap = await createImageBitmap(blob);
  const size = { width: bitmap.width, height: bitmap.height };
  bitmap.close();
  return {
    file: await blobToBase64(blob),
    mimeType: IMAGE_TYPES[request.format] as "image/png" | "image/jpeg" | "image/webp",
    ...size,
  };
}

/**
 * What a window answers to an agent's render request: layer boxes for `measure`, a video of the
 * frame's motion for `video`, the frame cropped to one layer's box for `layerId`, else the frame
 * or the whole page. `scale` sets pixels per design pixel (frames default to up to 2, videos to
 * 1); `maxSide` always caps the image. `time` shows the motion paused at that moment.
 */
export async function answerCanvasRenderRequest(
  event: RenderRequest,
  saved: CanvasPage,
  assets: readonly LoadedCanvasAsset[],
): Promise<CanvasSubmitRenderInput["result"]> {
  // At a breakpoint's width the frame host is that wide, so its breakpoint rules apply.
  const { width } = event;
  const page =
    width !== undefined && event.frameId
      ? {
          ...saved,
          frames: saved.frames.map((item) =>
            item.id === event.frameId ? designFrameAtWidth(item, width) : item,
          ),
        }
      : saved;
  const frame = event.frameId ? page.frames.find((item) => item.id === event.frameId) : null;
  if (event.export) return answerCanvasExport(event.export, page, assets);
  if (event.frameId && !frame) throw new Error("frame not found");
  if (event.measure) {
    if (!frame) throw new Error("measuring needs a frame");
    return measureCanvasFrameLayers(frame, assets, event.measure.layerIds, {
      styles: event.measure.styles ?? false,
      contentHeight: event.measure.contentHeight ?? false,
    });
  }
  const layerBox = async (of: CanvasPage["frames"][number], layerId: string) => {
    const [box] = (await measureCanvasFrameLayers(of, assets, [layerId])).layers;
    if (!box || box.width < 1 || box.height < 1) throw new Error("the layer is hidden or empty");
    return box;
  };
  if (event.video) {
    if (!frame) throw new Error("a video needs a frame");
    const rect = event.layerId
      ? await layerBox(frame, event.layerId)
      : { x: 0, y: 0, width: frame.width, height: frame.height };
    const factor = Math.min(event.scale ?? 1, event.maxSide / Math.max(rect.width, rect.height));
    const { exportCanvasVideo } = await import("./canvasVideoExport");
    const video = await exportCanvasVideo({ frame, layerId: null, rect }, assets, {
      format: event.video.format,
      size: evenVideoSize(rect.width * factor, rect.height * factor),
      durationMs: event.video.durationMs,
      fps: event.video.fps,
      background: page.color?.slice(0, 7) ?? DEFAULT_PAGE_COLOR,
    });
    if (video.blob.size > (CANVAS_VIDEO_MAX_BASE64 / 4) * 3)
      throw new Error("the video is too large to send; ask for a shorter or smaller one");
    return {
      video: await blobToBase64(video.blob),
      mimeType: video.mimeType,
      width: video.width,
      height: video.height,
      durationMs: video.durationMs,
      frames: video.frames,
    };
  }
  const type: ScreenshotType = event.format === "jpeg" ? "image/jpeg" : "image/png";
  const jpeg = type === "image/jpeg";
  const { time } = event;
  let blob: Blob;
  if (frame && event.layerId) {
    const box = await layerBox(frame, event.layerId);
    const factor = Math.min(event.scale ?? 2, event.maxSide / Math.max(box.width, box.height));
    blob =
      (jpeg ? await elementJpeg(frame, assets, box, factor, time) : null) ??
      (await exportCanvasRegionImage(frame, assets, box, factor, type, time));
  } else if (frame) {
    const rect = { x: 0, y: 0, width: frame.width, height: frame.height };
    blob =
      (jpeg
        ? await elementJpeg(
            frame,
            assets,
            rect,
            frameScale(frame, event.maxSide, event.scale),
            time,
          )
        : null) ??
      (await exportCanvasFrameImage(frame, assets, event.maxSide, event.scale, type, time));
  } else blob = await pageScreenshot(page, assets, event.maxSide, type, time);
  const data = await blobToBase64(blob);
  const bitmap = await createImageBitmap(blob);
  const size = { width: bitmap.width, height: bitmap.height };
  bitmap.close();
  return jpeg ? { jpeg: data, ...size } : { png: data, ...size };
}
