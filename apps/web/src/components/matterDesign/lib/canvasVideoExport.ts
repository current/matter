import type {
  CanvasExportEntry,
  CanvasVideoFormat,
} from "@t3tools/contracts/matterDesign/canvasLibrary";
import { DESIGN_LAYER_ATTRIBUTE } from "@t3tools/shared/matterDesign/designCanvasLayers";

import { drawTarget, type CanvasExportTarget } from "./canvasExport";
import {
  canDrawCanvasElements,
  createCanvasFrameElementCapture,
  hasPaint,
  withTimeout,
} from "./canvasElementCapture";
import { defaultVideoDurationMs } from "./canvasExportSettings";
import {
  attachDesignFrameRenderer,
  exportRenderContext,
  type LoadedCanvasAsset,
} from "./designCanvas";
import { designMotionLength, seekDesignMotion } from "./designMotion";

export type CanvasVideoFps = NonNullable<CanvasExportEntry["fps"]>;

export type CanvasVideoOptions = {
  format: CanvasVideoFormat;
  /** Output pixels; both sides even (see `evenVideoSize`). */
  size: { width: number; height: number };
  /** Default: the frame's motion length, at least 1 s, at most 60 s. */
  durationMs?: number | undefined;
  fps?: CanvasVideoFps | undefined;
  /** Painted behind the frame wherever the video is opaque (MP4, WebM without alpha). */
  background: string;
  signal?: AbortSignal | undefined;
  onProgress?: ((done: number, total: number) => void) | undefined;
};

export type CanvasVideo = {
  blob: Blob;
  mimeType: "video/mp4" | "video/webm";
  width: number;
  height: number;
  durationMs: number;
  frames: number;
};

const DEFAULT_FPS = 30;
/** Frames waiting in the encoder before capture pauses, so memory stays bounded. */
const MAX_ENCODE_QUEUE = 4;
const KEYFRAME_INTERVAL_S = 2;
const PAINT_TIMEOUT_MS = 3_000;

/** H.264 High, Main, then Baseline; high levels first so large frames still fit. */
const H264_CODECS = [
  "avc1.640034",
  "avc1.4d0034",
  "avc1.420034",
  "avc1.640028",
  "avc1.4d0028",
  "avc1.42001f",
];
const WEBM_CODECS = [
  { codec: "vp09.00.10.08", muxer: "V_VP9" },
  { codec: "vp8", muxer: "V_VP8" },
];

type EncoderChoice = { config: VideoEncoderConfig; alpha: boolean; muxerCodec: string };

const videoBitrate = (width: number, height: number, fps: number) =>
  Math.round(Math.min(40_000_000, Math.max(1_000_000, width * height * fps * 0.1)));

async function isSupported(config: VideoEncoderConfig): Promise<boolean> {
  try {
    return (await VideoEncoder.isConfigSupported(config)).supported === true;
  } catch {
    return false;
  }
}

/** MP4 is H.264, opaque. WebM is VP9 (else VP8) with alpha, else opaque. Null: none works. */
async function chooseVideoEncoder(
  format: CanvasVideoFormat,
  width: number,
  height: number,
  fps: number,
): Promise<EncoderChoice | null> {
  if (typeof VideoEncoder === "undefined" || typeof VideoFrame === "undefined") return null;
  const base = { width, height, framerate: fps, bitrate: videoBitrate(width, height, fps) };
  if (format === "mp4") {
    for (const codec of H264_CODECS) {
      const config: VideoEncoderConfig = { ...base, codec, avc: { format: "avc" } };
      if (await isSupported(config)) return { config, alpha: false, muxerCodec: "avc" };
    }
    return null;
  }
  for (const alpha of [true, false])
    for (const { codec, muxer } of WEBM_CODECS) {
      const config: VideoEncoderConfig = { ...base, codec, alpha: alpha ? "keep" : "discard" };
      if (await isSupported(config)) return { config, alpha, muxerCodec: muxer };
    }
  return null;
}

const support = new Map<CanvasVideoFormat, Promise<boolean>>();

/** Whether this browser encodes the format at all; the format menu offers it only then. */
export function canEncodeCanvasVideo(format: CanvasVideoFormat): Promise<boolean> {
  let supported = support.get(format);
  if (!supported) {
    supported = chooseVideoEncoder(format, 640, 360, DEFAULT_FPS).then((choice) => !!choice);
    support.set(format, supported);
  }
  return supported;
}

type VideoMuxer = {
  add: (chunk: EncodedVideoChunk, meta: EncodedVideoChunkMetadata | undefined) => void;
  finish: () => ArrayBuffer;
};

/** The muxers load only when a video export starts. */
async function createMuxer(
  format: CanvasVideoFormat,
  choice: EncoderChoice,
  width: number,
  height: number,
  fps: number,
): Promise<VideoMuxer> {
  if (format === "mp4") {
    const { Muxer, ArrayBufferTarget } = await import("mp4-muxer");
    const target = new ArrayBufferTarget();
    const muxer = new Muxer({
      target,
      video: { codec: "avc", width, height, frameRate: fps },
      fastStart: "in-memory",
    });
    return {
      add: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
      finish: () => {
        muxer.finalize();
        return target.buffer;
      },
    };
  }
  const { Muxer, ArrayBufferTarget } = await import("webm-muxer");
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: { codec: choice.muxerCodec, width, height, frameRate: fps, alpha: choice.alpha },
  });
  return {
    add: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    finish: () => {
      muxer.finalize();
      return target.buffer;
    },
  };
}

/** The frame's motion length, read from an off-screen render (fonts and images do not matter). */
async function frameMotionLength(frame: CanvasExportTarget["frame"]): Promise<number> {
  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  host.style.cssText = `position:fixed;left:-${frame.width + 10_000}px;top:0;width:${frame.width}px;height:${frame.height}px;visibility:hidden;pointer-events:none;`;
  const renderer = attachDesignFrameRenderer(host.attachShadow({ mode: "open" }));
  document.body.append(host);
  try {
    renderer.update(frame, exportRenderContext([]).context);
    await seekDesignMotion(renderer.root, 0);
    return designMotionLength(renderer.root);
  } finally {
    host.remove();
  }
}

/** Paints the target at one moment of its motion into a canvas of the output size. */
type VideoFramePainter = {
  paint: (timeMs: number) => Promise<HTMLCanvasElement>;
  release: () => void;
};

const fillBehind = (context: CanvasRenderingContext2D, background: string | null) => {
  if (!background) return;
  context.globalCompositeOperation = "destination-over";
  context.fillStyle = background;
  context.fillRect(0, 0, context.canvas.width, context.canvas.height);
  context.globalCompositeOperation = "source-over";
};

/**
 * HTML-in-Canvas: one live render, seeked and painted per frame. Throws (so the caller takes
 * the SVG path) when the API is missing or the first paint comes back empty.
 */
async function elementPainter(
  target: CanvasExportTarget,
  assets: readonly LoadedCanvasAsset[],
  size: { width: number; height: number },
  background: string | null,
): Promise<VideoFramePainter> {
  const capture = createCanvasFrameElementCapture(
    target.frame,
    assets,
    target.rect,
    size.width / target.rect.width,
    size,
  );
  const release = () => {
    capture.detach();
    capture.canvas.width = 0;
    capture.canvas.height = 0;
  };
  if (target.layerId !== null) {
    // As in a layer's image export: only the layer paints, at its place in the frame.
    capture.root.style.setProperty("visibility", "hidden", "important");
    for (const element of capture.root.querySelectorAll<HTMLElement>(`[${DESIGN_LAYER_ATTRIBUTE}]`))
      if (element.getAttribute(DESIGN_LAYER_ATTRIBUTE) === target.layerId)
        element.style.setProperty("visibility", "visible", "important");
  }
  const paint = async (timeMs: number) => {
    await seekDesignMotion(capture.root, timeMs);
    await withTimeout(capture.paint(), PAINT_TIMEOUT_MS);
    fillBehind(capture.context, background);
    return capture.canvas;
  };
  try {
    await withTimeout(capture.ready(), PAINT_TIMEOUT_MS);
    await seekDesignMotion(capture.root, 0);
    await withTimeout(capture.paint(), PAINT_TIMEOUT_MS);
    if (!hasPaint(capture.context)) throw new Error("Element capture painted nothing.");
  } catch (error) {
    release();
    throw error;
  }
  return { paint, release };
}

/** The SVG foreignObject path: the frame rebuilt detached and rasterized per frame. */
function svgPainter(
  target: CanvasExportTarget,
  assets: readonly LoadedCanvasAsset[],
  size: { width: number; height: number },
  background: string | null,
): VideoFramePainter {
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext("2d", { colorSpace: "srgb" });
  if (!context) throw new Error("Canvas export is unavailable in this browser.");
  return {
    paint: async (timeMs) => {
      context.clearRect(0, 0, size.width, size.height);
      await drawTarget(context, target, assets, { x: 0, y: 0, ...size }, timeMs);
      fillBehind(context, background);
      return canvas;
    },
    release: () => {
      canvas.width = 0;
      canvas.height = 0;
    },
  };
}

/**
 * Encodes a frame's (or a layer's) motion as MP4 (H.264, opaque, on `background`) or WebM
 * (VP9 with alpha where the encoder keeps it). Each video frame is the design seeked to
 * `i * 1000 / fps` ms and painted; capture waits while the encoder is behind. Aborting stops
 * between frames and rejects with the signal's reason.
 */
export async function exportCanvasVideo(
  target: CanvasExportTarget,
  assets: readonly LoadedCanvasAsset[],
  options: CanvasVideoOptions,
): Promise<CanvasVideo> {
  const { format, signal, onProgress } = options;
  const { width, height } = options.size;
  const fps = options.fps ?? DEFAULT_FPS;
  signal?.throwIfAborted();
  const choice = await chooseVideoEncoder(format, width, height, fps);
  if (!choice)
    throw new Error(
      typeof VideoEncoder === "undefined"
        ? "This browser cannot encode video."
        : `This browser cannot encode ${format === "mp4" ? "H.264 (MP4)" : "VP9 or VP8 (WebM)"} video at ${width}×${height}.`,
    );
  const durationMs =
    options.durationMs ?? defaultVideoDurationMs(await frameMotionLength(target.frame));
  const total = Math.max(1, Math.round((durationMs * fps) / 1000));
  const background = choice.alpha ? null : options.background;
  const muxer = await createMuxer(format, choice, width, height, fps);

  let failure: unknown = null;
  let wake: (() => void) | null = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => muxer.add(chunk, meta),
    error: (error) => {
      failure = error;
      wake?.();
    },
  });
  encoder.addEventListener("dequeue", () => wake?.());
  const onAbort = () => wake?.();
  signal?.addEventListener("abort", onAbort);
  const check = () => {
    signal?.throwIfAborted();
    if (failure) throw failure;
  };
  let painter: VideoFramePainter | null = null;
  try {
    encoder.configure(choice.config);
    if (canDrawCanvasElements())
      painter = await elementPainter(target, assets, options.size, background).catch(() => null);
    painter ??= svgPainter(target, assets, options.size, background);
    for (let index = 0; index < total; index++) {
      check();
      const source = await painter.paint((index * 1000) / fps);
      check();
      const frame = new VideoFrame(source, {
        timestamp: Math.round((index * 1_000_000) / fps),
        duration: Math.round(1_000_000 / fps),
      });
      try {
        encoder.encode(frame, { keyFrame: index % (fps * KEYFRAME_INTERVAL_S) === 0 });
      } finally {
        frame.close();
      }
      while (encoder.encodeQueueSize > MAX_ENCODE_QUEUE) {
        check();
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
        wake = null;
      }
      onProgress?.(index + 1, total);
    }
    await encoder.flush();
    check();
    const mimeType = format === "mp4" ? "video/mp4" : "video/webm";
    return {
      blob: new Blob([muxer.finish()], { type: mimeType }),
      mimeType,
      width,
      height,
      durationMs: (total * 1000) / fps,
      frames: total,
    };
  } finally {
    signal?.removeEventListener("abort", onAbort);
    if (encoder.state !== "closed") encoder.close();
    painter?.release();
  }
}

/** The inspector's running video export: frames done, frames in all, and its Cancel. */
export type CanvasVideoExportProgress = { done: number; total: number; cancel: () => void };

let current: CanvasVideoExportProgress | null = null;
const listeners = new Set<() => void>();
const publish = (next: CanvasVideoExportProgress | null) => {
  current = next;
  for (const listener of listeners) listener();
};

export const canvasVideoExportProgress = () => current;
export function subscribeCanvasVideoExport(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** An export row's video, published to the inspector's progress line and Cancel while it runs. */
export async function exportTrackedCanvasVideo(
  target: CanvasExportTarget,
  assets: readonly LoadedCanvasAsset[],
  options: Omit<CanvasVideoOptions, "signal" | "onProgress">,
): Promise<Blob> {
  const controller = new AbortController();
  const cancel = () => controller.abort(new DOMException("Export cancelled.", "AbortError"));
  let percent = -1;
  publish({ done: 0, total: 0, cancel });
  try {
    const video = await exportCanvasVideo(target, assets, {
      ...options,
      signal: controller.signal,
      // Whole percents only, so the inspector re-renders at most 100 times.
      onProgress: (done, total) => {
        const next = Math.floor((done / total) * 100);
        if (next === percent) return;
        percent = next;
        publish({ done, total, cancel });
      },
    });
    return video.blob;
  } finally {
    publish(null);
  }
}
