// oxlint-disable effecttsgo/global-timers -- Promise-based fitting with a plain debounce timer.
import {
  DESIGN_FRAME_MAX_HEIGHT,
  DESIGN_FRAME_MIN_SIZE,
} from "@t3tools/contracts/matterDesign/designCanvas";
import type { makeCanvasLibraryStore } from "./canvasLibraryStore.ts";
import { hasCanvasRenderClient, requestCanvasContentHeight } from "./canvasRenderRequests.ts";
import type { CanvasTurnCaller } from "./canvasTurnHistory.ts";

type Store = ReturnType<typeof makeCanvasLibraryStore>;
type Target = { workId: string; pageId: string; frameIds: readonly string[] };

const EDITOR_FIT_DELAY_MS = 250;

const clampHeight = (height: number) =>
  Math.min(DESIGN_FRAME_MAX_HEIGHT, Math.max(DESIGN_FRAME_MIN_SIZE, Math.ceil(height)));

/**
 * Measures hugging frames in an open window (at their width and at each breakpoint's) and
 * stores their content heights. Frames that do not hug, or a page with no window to measure in,
 * are left as they are. Returns the height each hugging frame has afterwards.
 */
export async function fitHugFrames(
  store: Store,
  target: Target,
  options: { signal?: AbortSignal | undefined; caller?: CanvasTurnCaller | undefined } = {},
): Promise<ReadonlyMap<string, number>> {
  const work = await store.get(target.workId);
  const page = work.pages.find((item) => item.id === target.pageId);
  const wanted = new Set(target.frameIds);
  const frames = (page?.frames ?? []).filter(
    (frame) => wanted.has(frame.id) && frame.heightMode === "hug",
  );
  const heights = new Map(frames.map((frame) => [frame.id, frame.height]));
  if (frames.length === 0 || !hasCanvasRenderClient()) return heights;
  // Each breakpoint is laid out at its own width too, so the canvas shows it at its height.
  const targets = frames.flatMap((frame) => [
    { frame, width: undefined, height: frame.height },
    ...(frame.breakpoints ?? []).map((breakpoint) => ({
      frame,
      width: breakpoint.width,
      height: breakpoint.height,
    })),
  ]);
  const measured = await Promise.all(
    targets.map(async ({ frame, width, height: stored }) => {
      const height = await requestCanvasContentHeight(
        store.publish,
        {
          workId: target.workId,
          pageId: target.pageId,
          frameId: frame.id,
          ...(width === undefined ? {} : { width }),
        },
        options.signal,
      ).catch(() => null);
      if (height === null || clampHeight(height) === stored) return null;
      return {
        frameId: frame.id,
        revision: frame.revision,
        height: clampHeight(height),
        ...(width === undefined ? {} : { width }),
      };
    }),
  );
  const changed = measured.filter((item): item is NonNullable<typeof item> => item !== null);
  if (changed.length === 0) return heights;
  const fitted = await store.fitFrameHeights(
    { workId: target.workId, pageId: target.pageId, heights: changed },
    options.caller,
  );
  for (const frame of fitted) heights.set(frame.id, frame.height);
  return heights;
}

const scheduled = new Map<
  string,
  { frameIds: Set<string>; timer: ReturnType<typeof setTimeout> }
>();

/** Editor edits arrive in bursts (typing, dragging): one fit per page after a short pause. */
export function scheduleHugFit(store: Store, target: Target): void {
  if (target.frameIds.length === 0 || !hasCanvasRenderClient()) return;
  const key = `${target.workId}/${target.pageId}`;
  const entry = scheduled.get(key);
  if (entry) clearTimeout(entry.timer);
  const frameIds = new Set([...(entry?.frameIds ?? []), ...target.frameIds]);
  scheduled.set(key, {
    frameIds,
    timer: setTimeout(() => {
      scheduled.delete(key);
      void fitHugFrames(store, { ...target, frameIds: [...frameIds] }).catch(() => {});
    }, EDITOR_FIT_DELAY_MS),
  });
}
