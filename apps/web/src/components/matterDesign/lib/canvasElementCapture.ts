import type { DesignFrame } from "@t3tools/contracts/matterDesign/designCanvas";
import { DESIGN_SHADER_TAG } from "@t3tools/shared/matterDesign/designCanvasShaders";

import {
  attachDesignFrameRenderer,
  designFontFamily,
  exportRenderContext,
  registerDesignFont,
  type LoadedCanvasAsset,
} from "./designCanvas";
import { joinDesignMotion, seekDesignMotion } from "./designMotion";
import {
  designShaderStillBlob,
  designShaderStillsSettled,
  paintDesignShaderStill,
} from "./designShaders";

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

export function withTimeout<A>(promise: Promise<A>, timeoutMs: number): Promise<A> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("Element capture timed out.")), timeoutMs);
    }),
  ]).finally(() => clearTimeout(timer));
}

/** Whether any pixel is painted; an element Chromium did not paint draws nothing, silently. */
export function hasPaint(context: CanvasRenderingContext2D): boolean {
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

const hasShaders = (frame: Pick<DesignFrame, "layers">) =>
  frame.layers.nodes.some((node) => node.type === "element" && node.tag === DESIGN_SHADER_TAG);

/**
 * Still frames of a frame's shader layers as data URLs, by layer ID: the SVG image an export
 * rasterizes cannot run WebGL, so each shader is painted to a bitmap first, laid out off screen
 * at its size in the frame. With `time`, each shows that moment of the frame's motion.
 */
export async function renderFrameShaderStills(
  frame: Pick<DesignFrame, "layers" | "style" | "keyframes" | "breakpoints" | "width" | "height">,
  assets: readonly LoadedCanvasAsset[],
  time?: number,
): Promise<Map<string, string> | undefined> {
  if (!hasShaders(frame)) return undefined;
  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  host.style.cssText = `position:fixed;left:-${frame.width + 10_000}px;top:0;width:${frame.width}px;height:${frame.height}px;visibility:hidden;pointer-events:none;`;
  const renderer = attachDesignFrameRenderer(host.attachShadow({ mode: "open" }), {
    shaders: "still",
  });
  document.body.append(host);
  try {
    renderer.update(frame, exportRenderContext(assets).context);
    // Seeked in the same task as the update, so no still is rendered at rest first.
    if (time !== undefined) await seekDesignMotion(renderer.root, time);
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

export type CanvasFrameElementCapture = {
  readonly canvas: HTMLCanvasElement;
  readonly context: CanvasRenderingContext2D;
  /** The rendered frame root, for seeking its motion between paints. */
  readonly root: HTMLElement;
  /** Resolves once shader stills, fonts and images have loaded and laid out. */
  readonly ready: () => Promise<void>;
  /** Clears the canvas and draws the frame as it now is (after any seek). */
  readonly paint: () => Promise<void>;
  /** Takes the canvas out of the document and frees the render; its pixels stay. */
  readonly detach: () => void;
};

/** Waits until data URLs painted as CSS backgrounds have decoded and laid out. */
async function settleBackgrounds(urls: Iterable<string>) {
  await Promise.all(
    [...urls].map((url) => {
      const image = new Image();
      image.src = url;
      return image.decode().catch(() => {});
    }),
  );
  await nextFrame();
  await nextFrame();
}

/**
 * Renders a frame into a connected, clipped capture canvas, to paint `rect` (frame pixels) at
 * `factor` image pixels per design pixel as many times as needed. `size` overrides the canvas
 * size (a video's even dimensions). Throws when the API is missing.
 */
export function createCanvasFrameElementCapture(
  frame: Pick<DesignFrame, "layers" | "style" | "keyframes" | "breakpoints" | "width" | "height">,
  assets: readonly LoadedCanvasAsset[],
  rect: { x: number; y: number; width: number; height: number },
  factor: number,
  size?: { width: number; height: number },
): CanvasFrameElementCapture {
  if (!canDrawCanvasElements()) throw new Error("HTML-in-Canvas is unavailable.");
  const canvas: PaintRequestingCanvas = document.createElement("canvas");
  canvas.width = size?.width ?? Math.max(1, Math.round(rect.width * factor));
  canvas.height = size?.height ?? Math.max(1, Math.round(rect.height * factor));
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
  renderer.update(frame, assetContext);
  // WebGL does not paint into this capture: shader layers show still frames, rendered again
  // for each moment the motion is seeked to (a video's frames).
  const paintShaderStills = (stills: ReadonlyMap<string, string>) => {
    for (const [layerId, url] of stills) {
      const element = renderer.element(layerId);
      if (element instanceof HTMLElement) paintDesignShaderStill(element, url);
    }
  };
  const leaveMotion = hasShaders(frame)
    ? joinDesignMotion(renderer.root, {
        seek: async (timeMs) => {
          const stills = await renderFrameShaderStills(frame, assets, timeMs);
          if (!stills) return;
          paintShaderStills(stills);
          await settleBackgrounds(stills.values());
        },
      })
    : () => {};
  const ready = async () => {
    const stills = await renderFrameShaderStills(frame, assets);
    if (stills) paintShaderStills(stills);
    await document.fonts.ready;
    await Promise.all(
      [...renderer.root.querySelectorAll("img")].map((image) => image.decode().catch(() => {})),
    );
    // CSS background images (data URLs) load after the first layout.
    await nextFrame();
    await nextFrame();
  };
  const paint = () =>
    new Promise<void>((resolve, reject) => {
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
  const detach = () => {
    leaveMotion();
    renderer.dispose();
    canvas.remove();
  };
  return { canvas, context, root: renderer.root, ready, paint, detach };
}

/**
 * Paints `rect` (frame pixels) of a frame's live render at `factor` image pixels per design
 * pixel, as the canvas shows it, `backdrop-filter` included, at rest or with its motion paused
 * at `time` ms. Pixels the frame leaves unpainted stay transparent. Throws when the API is
 * missing, nothing painted, or it takes over 3 s.
 */
export async function drawCanvasFrameElement(
  frame: Pick<DesignFrame, "layers" | "style" | "keyframes" | "breakpoints" | "width" | "height">,
  assets: readonly LoadedCanvasAsset[],
  rect: { x: number; y: number; width: number; height: number },
  factor: number,
  { time, timeoutMs = CAPTURE_TIMEOUT_MS }: { time?: number | undefined; timeoutMs?: number } = {},
): Promise<HTMLCanvasElement> {
  const { canvas, context, root, ready, paint, detach } = createCanvasFrameElementCapture(
    frame,
    assets,
    rect,
    factor,
  );
  try {
    await withTimeout(
      (async () => {
        await ready();
        if (time !== undefined) await seekDesignMotion(root, time);
        await paint();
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
    detach();
  }
}
