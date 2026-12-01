import type { DesignFrame } from "@t3tools/contracts";

import {
  attachDesignFrameRenderer,
  designFontFamily,
  exportRenderContext,
  registerDesignFont,
  type LoadedCanvasAsset,
} from "./designCanvas";
import { seekDesignMotion } from "./designMotion";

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

export type CanvasFrameElementCapture = {
  readonly canvas: HTMLCanvasElement;
  readonly context: CanvasRenderingContext2D;
  /** The rendered frame root, for seeking its motion between paints. */
  readonly root: HTMLElement;
  /** Resolves once fonts and images have loaded and laid out. */
  readonly ready: () => Promise<void>;
  /** Clears the canvas and draws the frame as it now is (after any seek). */
  readonly paint: () => Promise<void>;
  /** Takes the canvas out of the document; its pixels stay. */
  readonly detach: () => void;
};

/**
 * Renders a frame into a connected, clipped capture canvas, to paint `rect` (frame pixels) at
 * `factor` image pixels per design pixel as many times as needed. `size` overrides the canvas
 * size (a video's even dimensions). Throws when the API is missing.
 */
export function createCanvasFrameElementCapture(
  frame: Pick<DesignFrame, "layers" | "style" | "keyframes" | "width" | "height">,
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
  const { context: renderContext } = exportRenderContext(assets);
  for (const asset of assets)
    if (asset.mimeType === "font/woff2")
      registerDesignFont(asset, renderContext.fonts.get(designFontFamily(asset).toLowerCase())!);
  canvas.append(host);
  const context = canvas.getContext("2d");
  if (!context || !isElementDrawingContext(context))
    throw new Error("HTML-in-Canvas is unavailable.");
  document.body.append(canvas);
  renderer.update(frame, renderContext);
  const ready = async () => {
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
  return { canvas, context, root: renderer.root, ready, paint, detach: () => canvas.remove() };
}

/**
 * Paints `rect` (frame pixels) of a frame's live render at `factor` image pixels per design
 * pixel, as the canvas shows it, `backdrop-filter` included, at rest or with its motion paused
 * at `time` ms. Pixels the frame leaves unpainted stay transparent. Throws when the API is
 * missing, nothing painted, or it takes over 3 s.
 */
export async function drawCanvasFrameElement(
  frame: Pick<DesignFrame, "layers" | "style" | "keyframes" | "width" | "height">,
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
