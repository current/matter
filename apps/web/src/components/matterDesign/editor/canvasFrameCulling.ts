// Which frames keep their layers in the DOM. A frame within half a viewport of the screen is near:
// its layers are built, a few per animation frame, nearest the centre first. A built frame that
// leaves skips rendering (`content-visibility: hidden`) but keeps its DOM; one never near stays an
// empty root in its own fill. CanvasFrameView adds the frames it pins (selection, edits, agents).

import type { DesignViewport } from "@t3tools/contracts/matterDesign/designCanvas";

/** Near: within this share of the viewport's size beyond its edges. */
const NEAR_MARGIN = 0.5;
/** A near frame stays near until it is this far out, so a pan along the edge does not flip it. */
const FAR_MARGIN = 1;
/** An animation frame builds frames for at most this long (always one), keeping a pan smooth... */
const BUILD_BUDGET_MS = 8;
/** ...or this long while a frame on screen still shows only its fill (a page opening). */
const ON_SCREEN_BUILD_BUDGET_MS = 24;

type FrameRect = { id: string; x: number; y: number; width: number; height: number };
type Watcher = { near: boolean | null; listener: (near: boolean) => void };
type Build = { run: () => void; priority: number };

export type CanvasFrameCuller = {
  /** Calls `listener` with whether the frame is near, once known and on every change. */
  watch: (frameId: string, listener: (near: boolean) => void) => () => void;
  /**
   * Builds a frame's layers soon: now if this animation frame's budget allows, else in a later
   * one, nearest the viewport's centre first. Returns a cancel.
   */
  build: (frameId: string, run: () => void) => () => void;
  /** The camera moved, the viewport took another size or the frames changed. */
  update: (
    change: Partial<{
      view: DesignViewport;
      size: { width: number; height: number };
      frames: readonly FrameRect[];
    }>,
  ) => void;
  dispose: () => void;
};

export function createCanvasFrameCuller(): CanvasFrameCuller {
  let view: DesignViewport | null = null;
  let size = { width: 0, height: 0 };
  let frames: readonly FrameRect[] = [];
  const watchers = new Map<string, Watcher>();
  const queue = new Map<string, Build>();
  let scheduled = 0;
  /** Spent on builds since this animation frame began. */
  let spent = 0;
  let reset = 0;
  const charge = (ms: number) => {
    spent += ms;
    if (reset) return;
    reset = requestAnimationFrame(() => {
      reset = 0;
      spent = 0;
    });
  };

  /** Distance of a frame's centre from the viewport's centre, in screen pixels. */
  const distance = (frame: FrameRect) => {
    if (!view) return 0;
    const x = view.x + (frame.x + frame.width / 2) * view.zoom - size.width / 2;
    const y = view.y + (frame.y + frame.height / 2) * view.zoom - size.height / 2;
    return Math.hypot(x, y);
  };
  const isNear = (
    frame: FrameRect,
    was: boolean | null,
    margin = was ? FAR_MARGIN : NEAR_MARGIN,
  ) => {
    if (!view) return false;
    const left = view.x + frame.x * view.zoom;
    const top = view.y + frame.y * view.zoom;
    return (
      left + frame.width * view.zoom >= -size.width * margin &&
      top + frame.height * view.zoom >= -size.height * margin &&
      left <= size.width * (1 + margin) &&
      top <= size.height * (1 + margin)
    );
  };

  const flush = () => {
    const onScreen = frames.some((frame) => queue.has(frame.id) && isNear(frame, false, 0));
    const budget = onScreen ? ON_SCREEN_BUILD_BUDGET_MS : BUILD_BUDGET_MS;
    const order = [...queue].toSorted(([, a], [, b]) => a.priority - b.priority);
    for (const [frameId, item] of order) {
      if (spent >= budget) break;
      queue.delete(frameId);
      const start = performance.now();
      item.run();
      charge(performance.now() - start);
    }
    if (queue.size > 0 && !scheduled)
      scheduled = requestAnimationFrame(() => {
        scheduled = 0;
        spent = 0;
        flush();
      });
  };

  const recompute = () => {
    if (!view || size.width <= 0 || size.height <= 0) return;
    for (const frame of frames) {
      const watcher = watchers.get(frame.id);
      if (!watcher) continue;
      const near = isNear(frame, watcher.near);
      const queued = queue.get(frame.id);
      if (queued) queued.priority = distance(frame);
      if (near === watcher.near) continue;
      watcher.near = near;
      watcher.listener(near);
    }
    if (queue.size > 0) flush();
  };

  return {
    watch: (frameId, listener) => {
      const watcher: Watcher = { near: null, listener };
      watchers.set(frameId, watcher);
      const frame = frames.find((item) => item.id === frameId);
      if (frame && view && size.width > 0 && size.height > 0) {
        watcher.near = isNear(frame, null);
        listener(watcher.near);
      }
      return () => {
        if (watchers.get(frameId) === watcher) watchers.delete(frameId);
        queue.delete(frameId);
      };
    },
    build: (frameId, run) => {
      const frame = frames.find((item) => item.id === frameId);
      const item: Build = { run, priority: frame ? distance(frame) : 0 };
      queue.set(frameId, item);
      flush();
      return () => {
        if (queue.get(frameId) === item) queue.delete(frameId);
      };
    },
    update: (change) => {
      if (change.view) view = change.view;
      if (change.size) size = change.size;
      if (change.frames) frames = change.frames;
      recompute();
    },
    dispose: () => {
      cancelAnimationFrame(scheduled);
      cancelAnimationFrame(reset);
      scheduled = 0;
      reset = 0;
      // A remount (StrictMode's in development) reuses this culler: a budget left spent with
      // its reset cancelled would stall every later build.
      spent = 0;
      queue.clear();
      watchers.clear();
    },
  };
}
