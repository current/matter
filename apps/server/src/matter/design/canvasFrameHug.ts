// @effect-diagnostics globalTimers:off -- Promise-based fitting with a plain debounce timer.
import { DESIGN_FRAME_MAX_HEIGHT, DESIGN_FRAME_MIN_SIZE } from "@t3tools/contracts";
import type { makeCanvasLibraryStore } from "./canvasLibraryStore.ts";
import { hasCanvasRenderClient, requestCanvasContentHeight } from "./canvasRenderRequests.ts";
import type { CanvasTurnCaller } from "./canvasTurnHistory.ts";

type Store = ReturnType<typeof makeCanvasLibraryStore>;
type Target = { workId: string; pageId: string; frameIds: readonly string[] };

const EDITOR_FIT_DELAY_MS = 250;

const clampHeight = (height: number) =>
  Math.min(DESIGN_FRAME_MAX_HEIGHT, Math.max(DESIGN_FRAME_MIN_SIZE, Math.ceil(height)));

/**
 * Measures hugging frames in an open window and stores their content heights. Frames that do
 * not hug, or a page with no window to measure in, are left as they are. Returns the height
 * each hugging frame has afterwards.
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
  const measured = await Promise.all(
    frames.map(async (frame) => {
      const height = await requestCanvasContentHeight(
        store.publish,
        { workId: target.workId, pageId: target.pageId, frameId: frame.id },
        options.signal,
      ).catch(() => null);
      return height === null
        ? null
        : { frameId: frame.id, revision: frame.revision, height: clampHeight(height) };
    }),
  );
  const changed = measured.filter(
    (item): item is NonNullable<typeof item> =>
      item !== null && item.height !== heights.get(item.frameId),
  );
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
