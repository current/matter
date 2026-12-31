import type { CanvasPage } from "@t3tools/contracts/matterDesign/canvasLibrary";
import type { DesignFrame } from "@t3tools/contracts/matterDesign/designCanvas";
import { expect, it } from "vite-plus/test";

import { answerCanvasRenderRequest } from "./canvasExport";
import { canEncodeCanvasVideo, exportCanvasVideo } from "./canvasVideoExport";

const mp4 = await canEncodeCanvasVideo("mp4");
const webm = await canEncodeCanvasVideo("webm");

const fadingFrame = (durationMs: number): DesignFrame => ({
  id: "fade",
  title: "Fade",
  x: 0,
  y: 0,
  width: 40,
  height: 30,
  revision: 1,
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
          style: `width:20px;height:20px;background:#ff0000;animation:fade ${durationMs}ms linear`,
        },
        children: [],
      },
    ],
  },
});

const target = (frame: DesignFrame) => ({
  frame,
  layerId: null,
  rect: { x: 0, y: 0, width: frame.width, height: frame.height },
});

const magic = async (blob: Blob) => new Uint8Array(await blob.slice(0, 8).arrayBuffer());

it.skipIf(!mp4)("encodes a frame's motion as an MP4 with one frame per tick", async () => {
  const progress: number[] = [];
  const video = await exportCanvasVideo(target(fadingFrame(300)), [], {
    format: "mp4",
    size: { width: 40, height: 30 },
    durationMs: 300,
    fps: 24,
    background: "#f5f5f4",
    onProgress: (done) => progress.push(done),
  });
  expect(video).toMatchObject({ mimeType: "video/mp4", width: 40, height: 30, frames: 7 });
  expect(video.blob.type).toBe("video/mp4");
  expect(video.blob.size).toBeGreaterThan(0);
  // "ftyp" box at byte 4.
  expect(String.fromCharCode(...(await magic(video.blob)).slice(4, 8))).toBe("ftyp");
  expect(progress).toEqual([1, 2, 3, 4, 5, 6, 7]);
});

it.skipIf(!webm)("encodes WebM and stops early when cancelled", async () => {
  const video = await exportCanvasVideo(target(fadingFrame(300)), [], {
    format: "webm",
    size: { width: 40, height: 30 },
    durationMs: 300,
    fps: 24,
    background: "#f5f5f4",
  });
  expect(video).toMatchObject({ mimeType: "video/webm", frames: 7 });
  expect(video.blob.type).toBe("video/webm");
  // EBML header.
  expect(Array.from((await magic(video.blob)).slice(0, 4))).toEqual([0x1a, 0x45, 0xdf, 0xa3]);

  const controller = new AbortController();
  let painted = 0;
  await expect(
    exportCanvasVideo(target(fadingFrame(1000)), [], {
      format: "webm",
      size: { width: 40, height: 30 },
      durationMs: 1000,
      fps: 24,
      background: "#f5f5f4",
      signal: controller.signal,
      onProgress: (done) => {
        painted = done;
        if (done === 2) controller.abort();
      },
    }),
  ).rejects.toMatchObject({ name: "AbortError" });
  expect(painted).toBe(2);
});

it.skipIf(!webm)("answers an agent's video request, as long as the motion by default", async () => {
  const page: CanvasPage = {
    id: "page",
    title: "Page",
    viewport: { x: 0, y: 0, zoom: 1 },
    comments: [],
    frames: [fadingFrame(1500)],
  };
  const result = await answerCanvasRenderRequest(
    {
      type: "render",
      requestId: "render_video",
      workId: "work",
      pageId: "page",
      frameId: "fade",
      maxSide: 1600,
      video: { format: "webm", fps: 24 },
    },
    page,
    [],
  );
  expect(result).toMatchObject({
    mimeType: "video/webm",
    width: 40,
    height: 30,
    durationMs: 1500,
    frames: 36,
  });
  expect("video" in result && result.video.length).toBeGreaterThan(0);
});
