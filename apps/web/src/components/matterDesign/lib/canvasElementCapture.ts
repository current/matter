import type { DesignFrame } from "@t3tools/contracts";
import { DESIGN_SHADER_TAG } from "@t3tools/shared/matterDesign/designCanvasShaders";

import {
  attachDesignFrameRenderer,
  designFontFamily,
  exportRenderContext,
  registerDesignFont,
  type LoadedCanvasAsset,
} from "./designCanvas";
import { designShaderStillBlob, designShaderStillsSettled } from "./designShaders";

/** Chromium's HTML-in-Canvas; the desktop app turns it on with the CanvasDrawElement feature. */
type ElementDrawingContext = CanvasRenderingContext2D & {
  drawElementImage: (element: Element, x: number, y: number) => unknown;
};
type PaintRequestingCanvas = HTMLCanvasElement & { requestPaint?: () => void };

const CAPTURE_TIMEOUT_MS = 3_000;

const isElementDrawingContext = (
  context: CanvasRenderingContext2D,
): context is ElementDrawingContext =>
  typeof (context as Partial<ElementDrawingContext>).drawElementImage === "function";

export const canDrawCanvasElements = () =>
  typeof CanvasRenderingContext2D !== "undefined" &&
  isElementDrawingContext(CanvasRenderingContext2D.prototype);

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

function withTimeout<A>(promise: Promise<A>, timeoutMs: number): Promise<A> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("Element capture timed out.")), timeoutMs);
    }),
  ]).finally(() => clearTimeout(timer));
}

/** Whether any pixel is painted; an element Chromium did not paint draws nothing, silently. */
function hasPaint(context: CanvasRenderingContext2D): boolean {
  const { data } = context.getImageData(0, 0, context.canvas.width, context.canvas.height);
  for (let index = 3; index < data.length; index += 4) if (data[index] !== 0) return true;
  return false;
}

const blobDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error("Could not read a shader still."));
    reader.readAsDataURL(blob);
  });

/**
 * Still frames of a frame's shader layers as data URLs, by layer ID: the SVG image an export
 * rasterizes cannot run WebGL, so each shader is painted to a bitmap first, laid out off screen
 * at its size in the frame.
 */
export async function renderFrameShaderStills(
  frame: Pick<DesignFrame, "layers" | "style" | "width" | "height">,
  assets: readonly LoadedCanvasAsset[],
): Promise<Map<string, string> | undefined> {
  if (!frame.layers.nodes.some((node) => node.type === "element" && node.tag === DESIGN_SHADER_TAG))
    return undefined;
  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  host.style.cssText = `position:fixed;left:-${frame.width + 10_000}px;top:0;width:${frame.width}px;height:${frame.height}px;visibility:hidden;pointer-events:none;`;
  const renderer = attachDesignFrameRenderer(host.attachShadow({ mode: "open" }), {
    shaders: "still",
  });
  document.body.append(host);
  try {
    renderer.update(frame, exportRenderContext(assets).context);
    await designShaderStillsSettled(renderer.root);
    const stills = new Map<string, string>();
    for (const node of frame.layers.nodes) {
      if (node.type !== "element" || node.tag !== DESIGN_SHADER_TAG) continue;
      const element = renderer.element(node.id);
      const blob = element instanceof HTMLElement ? designShaderStillBlob(element) : null;
      if (blob) stills.set(node.id, await blobDataUrl(blob));
    }
    return stills;
  } finally {
    renderer.dispose();
    host.remove();
  }
}

/**
 * Paints `rect` (frame pixels) of a frame's live render at `factor` image pixels per design
 * pixel, as the canvas shows it, `backdrop-filter` included. Pixels the frame leaves unpainted
 * stay transparent. Throws when the API is missing, nothing painted, or it takes over 3 s.
 */
export async function drawCanvasFrameElement(
  frame: Pick<DesignFrame, "layers" | "style" | "width" | "height">,
  assets: readonly LoadedCanvasAsset[],
  rect: { x: number; y: number; width: number; height: number },
  factor: number,
  timeoutMs = CAPTURE_TIMEOUT_MS,
): Promise<HTMLCanvasElement> {
  if (!canDrawCanvasElements()) throw new Error("HTML-in-Canvas is unavailable.");
  const canvas: PaintRequestingCanvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(rect.width * factor));
  canvas.height = Math.max(1, Math.round(rect.height * factor));
  canvas.setAttribute("layoutsubtree", "");
  canvas.setAttribute("aria-hidden", "true");
  canvas.inert = true;
  // Chromium draws nothing for a canvas outside the viewport or at opacity 0, and throws for
  // visibility:hidden; clipped away in place it still paints. CSS size sets the drawn scale.
  canvas.style.cssText = `position:fixed;left:0;top:0;width:${canvas.width / factor}px;height:${canvas.height / factor}px;clip-path:inset(50%);pointer-events:none;`;
  const host = document.createElement("div");
  host.style.cssText = `width:${frame.width}px;height:${frame.height}px;`;
  const renderer = attachDesignFrameRenderer(host.attachShadow({ mode: "open" }));
  const { context: assetContext } = exportRenderContext(assets);
  for (const asset of assets)
    if (asset.mimeType === "font/woff2")
      registerDesignFont(asset, assetContext.fonts.get(designFontFamily(asset).toLowerCase())!);
  canvas.append(host);
  const context = canvas.getContext("2d");
  if (!context || !isElementDrawingContext(context))
    throw new Error("HTML-in-Canvas is unavailable.");
  document.body.append(canvas);
  try {
    await withTimeout(
      (async () => {
        // WebGL does not paint into this capture: shader layers show still frames.
        const shaderStills = await renderFrameShaderStills(frame, assets);
        const renderContext = shaderStills ? { ...assetContext, shaderStills } : assetContext;
        renderer.update(frame, renderContext);
        await document.fonts.ready;
        await Promise.all(
          [...renderer.root.querySelectorAll("img")].map((image) => image.decode().catch(() => {})),
        );
        // CSS background images (data URLs) load after the first layout.
        await nextFrame();
        await nextFrame();
        await new Promise<void>((resolve, reject) => {
          canvas.addEventListener(
            "paint",
            () => {
              try {
                context.reset();
                context.drawElementImage(host, -rect.x * factor, -rect.y * factor);
                resolve();
              } catch (error) {
                reject(error);
              }
            },
            { once: true },
          );
          if (canvas.requestPaint) canvas.requestPaint();
          else void nextFrame().then(() => canvas.dispatchEvent(new Event("paint")));
        });
      })(),
      timeoutMs,
    );
    if (!hasPaint(context)) throw new Error("Element capture painted nothing.");
    return canvas;
  } catch (error) {
    canvas.width = 0;
    canvas.height = 0;
    throw error;
  } finally {
    renderer.dispose();
    canvas.remove();
  }
}
