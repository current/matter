// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-timers -- Promise-based render requests with plain timeouts.
import * as NodeCrypto from "node:crypto";
import type {
  CanvasMeasuredLayer,
  CanvasStreamEvent,
  CanvasSubmitRenderInput,
  CanvasVideoFormat,
} from "@t3tools/contracts/matterDesign/canvasLibrary";
import { jpegDimensions } from "./jpegHeader.ts";
import { pngDimensions } from "./pngHeader.ts";

const RENDER_TIMEOUT_MS = 20_000;
/** A full-size PDF of many frames takes longer than a screenshot. */
const EXPORT_TIMEOUT_MS = 90_000;
/** A video paints and encodes every frame of its length; a minute at 60 fps takes a while. */
const VIDEO_TIMEOUT_MS = 10 * 60_000;
/** Measuring only lays the frame out; a tree read waits this long before showing `?`. */
const CANVAS_MEASURE_TIMEOUT_MS = 5_000;
type RenderEvent = Extract<CanvasStreamEvent, { type: "render" }>;
type RenderResult = {
  data: string;
  mimeType: "image/png" | "image/jpeg";
  width: number;
  height: number;
};
type Answer = CanvasSubmitRenderInput["result"];
type Pending = {
  /** Settles the request with a window's answer. */
  answer: (result: Answer) => void;
  timer: ReturnType<typeof setTimeout>;
};
const pending = new Map<string, Pending>();
/** Editor clients currently subscribed to canvas events; only they can rasterize a frame. */
let renderClients = 0;

export function registerCanvasRenderClient(): () => void {
  renderClients++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    renderClients--;
  };
}

/** Whether a window could answer a render request right now. */
export const hasCanvasRenderClient = () => renderClients > 0;

/** One request on the render channel; the first answer wins. */
function requestFromWindow<A>(
  publish: (event: RenderEvent) => void,
  input: Omit<RenderEvent, "type" | "requestId">,
  options: {
    signal: AbortSignal | undefined;
    timeoutMs: number;
    label: string;
    accept: (answer: Answer) => A;
  },
): Promise<A> {
  const { signal, label } = options;
  if (renderClients <= 0)
    return Promise.reject(
      new Error(`${label}s need an open Matter window. Ask the user to open Matter, then retry.`),
    );
  if (signal?.aborted) return Promise.reject(new Error(`${label} cancelled.`));
  const requestId = `render_${NodeCrypto.randomUUID()}`;
  return new Promise<A>((resolve, reject) => {
    const settle = () => {
      const entry = pending.get(requestId);
      if (entry) clearTimeout(entry.timer);
      pending.delete(requestId);
      signal?.removeEventListener("abort", abort);
    };
    const abort = () => {
      settle();
      reject(new Error(`${label} cancelled.`));
    };
    pending.set(requestId, {
      answer: (result) => {
        settle();
        try {
          resolve(options.accept(result));
        } catch (error) {
          reject(error as Error);
        }
      },
      timer: setTimeout(() => {
        settle();
        reject(new Error(`No Matter window answered the ${label.toLowerCase()} request in time.`));
      }, options.timeoutMs),
    });
    signal?.addEventListener("abort", abort, { once: true });
    publish({ type: "render", requestId, ...input });
  });
}

/**
 * The server has no layout engine, so an open Matter window renders the frame through the same
 * sanitized renderer the canvas uses and posts back a PNG, or a JPEG when `format` asks for one
 * (older windows still answer PNG). The first answer wins. With `layerId` the image is the
 * frame cropped to that layer's box.
 */
export function requestCanvasRender(
  publish: (event: RenderEvent) => void,
  input: {
    workId: string;
    pageId: string;
    frameId: string | null;
    maxSide: number;
    layerId?: string;
    scale?: 1 | 2;
    format?: "jpeg";
    time?: number;
    /** Lay the frame out at this breakpoint width. */
    width?: number;
  },
  signal?: AbortSignal,
): Promise<RenderResult> {
  return requestFromWindow(publish, input, {
    signal,
    timeoutMs: RENDER_TIMEOUT_MS,
    label: "Screenshot",
    accept: (result) => {
      if ("error" in result) throw new Error(`Screenshot failed: ${result.error}`);
      if ("jpeg" in result) {
        const dimensions = jpegDimensions(Buffer.from(result.jpeg, "base64"));
        if (!dimensions)
          throw new Error("Screenshot failed: the renderer returned an invalid JPEG.");
        return { data: result.jpeg, mimeType: "image/jpeg", ...dimensions };
      }
      if (!("png" in result)) throw new Error("Screenshot failed: the window returned no image.");
      const dimensions = pngDimensions(Buffer.from(result.png, "base64"));
      if (!dimensions) throw new Error("Screenshot failed: the renderer returned an invalid PNG.");
      return { data: result.png, mimeType: "image/png", ...dimensions };
    },
  });
}

/**
 * A video of one frame's motion (or a layer's box of it), rendered and encoded by an open
 * window: each video frame is the canvas render paused at its time, encoded with WebCodecs.
 * MP4 is H.264 on the page colour; WebM is VP9 and keeps transparency where the window can.
 */
export function requestCanvasVideo(
  publish: (event: RenderEvent) => void,
  input: {
    workId: string;
    pageId: string;
    frameId: string;
    layerId?: string;
    maxSide: number;
    scale?: 1 | 2;
    width?: number;
    video: { format: CanvasVideoFormat; durationMs?: number; fps?: 24 | 30 | 60 };
  },
  signal?: AbortSignal,
): Promise<{
  data: string;
  mimeType: "video/mp4" | "video/webm";
  width: number;
  height: number;
  durationMs: number;
  frames: number;
}> {
  return requestFromWindow(publish, input, {
    signal,
    timeoutMs: VIDEO_TIMEOUT_MS,
    label: "Video",
    accept: (result) => {
      if ("error" in result) throw new Error(`Video export failed: ${result.error}`);
      if (!("video" in result))
        throw new Error("Video export failed: this Matter window cannot render video.");
      const expected = input.video.format === "mp4" ? "video/mp4" : "video/webm";
      if (result.mimeType !== expected)
        throw new Error(`Video export failed: the window answered ${result.mimeType}.`);
      const { video, ...rest } = result;
      return { data: video, ...rest };
    },
  });
}

/**
 * Layer boxes (and optionally computed styles) of one frame, laid out by an open window.
 * Layers the window could not find (text layers, hidden or missing ones) are left out.
 */
export function requestCanvasMeasure(
  publish: (event: RenderEvent) => void,
  input: {
    workId: string;
    pageId: string;
    frameId: string;
    layerIds: readonly string[];
    styles?: boolean;
    /** Lay the frame out at this breakpoint width. */
    width?: number;
  },
  signal?: AbortSignal,
  timeoutMs = CANVAS_MEASURE_TIMEOUT_MS,
): Promise<Map<string, CanvasMeasuredLayer>> {
  const wanted = new Set(input.layerIds);
  return requestFromWindow(
    publish,
    {
      workId: input.workId,
      pageId: input.pageId,
      frameId: input.frameId,
      maxSide: 64,
      ...(input.width === undefined ? {} : { width: input.width }),
      measure: { layerIds: [...wanted], ...(input.styles ? { styles: true } : {}) },
    },
    {
      signal,
      timeoutMs,
      label: "Measurement",
      accept: (result) => {
        if ("error" in result) throw new Error(`Measuring failed: ${result.error}`);
        // An older window answers every render request with an image.
        if (!("layers" in result))
          throw new Error("Measuring failed: this Matter window cannot measure layers.");
        return new Map(
          result.layers.filter((layer) => wanted.has(layer.id)).map((layer) => [layer.id, layer]),
        );
      },
    },
  );
}

/** A frame's content height, laid out by an open window with an automatic height. */
export function requestCanvasContentHeight(
  publish: (event: RenderEvent) => void,
  /** With `width`, laid out at that breakpoint width. */
  input: { workId: string; pageId: string; frameId: string; width?: number },
  signal?: AbortSignal,
): Promise<number> {
  return requestFromWindow(
    publish,
    { ...input, maxSide: 64, measure: { layerIds: [], contentHeight: true } },
    {
      signal,
      timeoutMs: CANVAS_MEASURE_TIMEOUT_MS,
      label: "Measurement",
      accept: (result) => {
        if ("error" in result) throw new Error(`Measuring failed: ${result.error}`);
        if (!("layers" in result) || result.contentHeight === undefined)
          throw new Error("Measuring failed: this Matter window cannot measure content height.");
        return result.contentHeight;
      },
    },
  );
}

type ExportRequest = NonNullable<RenderEvent["export"]>;
export type CanvasExportFile = Extract<Answer, { file: string }>;

/**
 * A full-size export file (image, SVG or a PDF of every target), rendered by an open window
 * through the same exporter as the user's export rows.
 */
export function requestCanvasExport(
  publish: (event: RenderEvent) => void,
  /** With `width`, the one target frame laid out at that breakpoint width. */
  input: { workId: string; pageId: string; width?: number } & ExportRequest,
  signal?: AbortSignal,
): Promise<CanvasExportFile> {
  const { workId, pageId, width, ...request } = input;
  const [first] = request.targets;
  return requestFromWindow(
    publish,
    {
      workId,
      pageId,
      frameId: first?.frameId ?? null,
      ...(first?.layerId !== undefined ? { layerId: first.layerId } : {}),
      ...(width === undefined ? {} : { width }),
      maxSide: 4096,
      export: request,
    },
    {
      signal,
      timeoutMs: EXPORT_TIMEOUT_MS,
      label: "Export",
      accept: (result) => {
        if ("error" in result) throw new Error(`Export failed: ${result.error}`);
        // An older window answers every render request with a screenshot.
        if (!("file" in result))
          throw new Error(
            "Export failed: this Matter window predates exports. Ask the user to reload Matter, then retry.",
          );
        return result;
      },
    },
  );
}

export function submitCanvasRender(input: CanvasSubmitRenderInput): boolean {
  const entry = pending.get(input.requestId);
  if (!entry) return false;
  entry.answer(input.result);
  return true;
}
