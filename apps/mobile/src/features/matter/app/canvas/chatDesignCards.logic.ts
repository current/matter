import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  CanvasPage,
  CanvasTurnActivity,
  CanvasWork,
  CanvasWorkSummary,
} from "@t3tools/contracts/matterDesign/canvasLibrary";
import type { DesignFrame } from "@t3tools/contracts/matterDesign/designCanvas";
import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts/orchestrationV2";

const DESIGN_TOOL_NAME =
  /^(?:(?:mcp__t3[-_]?code(?:[-_]direct)?__|(?:t3[-_]?code(?:[-_]direct)?)(?:[.:/]|\s*·\s*))?design_[a-z_]+)(?:\s+(?:complete|completed))?$/i;

function isDesignToolItem(item: OrchestrationV2ProjectedTurnItem["item"]): boolean {
  if (item.type !== "dynamic_tool") return false;
  const candidate = item.toolName ?? item.title ?? "";
  return DESIGN_TOOL_NAME.test(candidate.trim());
}

/**
 * Counts completed Matter Design tool items in the thread's timeline. Advancing this count
 * triggers a fresh `turnActivity` read while a turn runs, with zero polling timers.
 */
export function designToolCompletionCount(
  entries: ReadonlyArray<OrchestrationV2ProjectedTurnItem>,
): number {
  let count = 0;
  for (const entry of entries) {
    if (entry.item.status === "completed" && isDesignToolItem(entry.item)) count += 1;
  }
  return count;
}

/**
 * Picks the page and frames one turn card should preview, matching web's `CanvasTurnCard`:
 * frames created or updated by that turn, falling back to `firstFrameId` or the page's first frame.
 */
export function selectTurnFrames(
  work: Pick<CanvasWork, "pages"> | null,
  activity: Pick<
    CanvasTurnActivity,
    "pageId" | "createdFrameIds" | "updatedFrameIds" | "firstFrameId"
  >,
): { readonly page: CanvasPage | null; readonly frames: ReadonlyArray<DesignFrame> } {
  if (!work) return { page: null, frames: [] };
  const page = work.pages.find((item) => item.id === activity.pageId) ?? work.pages[0] ?? null;
  if (!page) return { page: null, frames: [] };
  const changedIds = new Set([...activity.createdFrameIds, ...activity.updatedFrameIds]);
  const changedFrames = page.frames.filter((frame) => changedIds.has(frame.id));
  if (changedFrames.length > 0) return { page, frames: changedFrames };
  const fallback =
    page.frames.find((frame) => frame.id === activity.firstFrameId) ?? page.frames[0] ?? null;
  return { page, frames: fallback ? [fallback] : [] };
}

/**
 * Run IDs that already have a final local assistant message in `entries` (those turns render
 * their design cards inline under that message in `ChatMessageRows`).
 */
export function inlineDesignRunIds(
  entries: ReadonlyArray<OrchestrationV2ProjectedTurnItem>,
  threadId: ThreadId,
  working: boolean,
): ReadonlySet<string> {
  const result = new Set<string>();
  let turnEnded = !working;
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]!;
    const { item } = entry;
    if (item.type === "user_message") {
      if (item.text.trim().length > 0 || item.attachments.length > 0) turnEnded = true;
      continue;
    }
    if (item.type === "assistant_message") {
      if (item.text.trim().length === 0 && (item.attachments?.length ?? 0) === 0) continue;
      if (
        turnEnded &&
        !item.streaming &&
        item.runId &&
        entry.visibility === "local" &&
        entry.sourceThreadId === threadId &&
        item.threadId === threadId
      ) {
        result.add(item.runId);
      }
      turnEnded = false;
    }
  }
  return result;
}

/**
 * Footer cards: live or unmatched turn activities in `entries`, plus linked works with no
 * turn-history card so previously generated work stays discoverable without duplicates.
 */
export function selectFooterDesignCards(input: {
  readonly activities: ReadonlyArray<CanvasTurnActivity>;
  readonly linkedWorks: ReadonlyArray<CanvasWorkSummary>;
  readonly entries: ReadonlyArray<OrchestrationV2ProjectedTurnItem>;
  readonly threadId: ThreadId;
  readonly working: boolean;
}): {
  readonly activities: ReadonlyArray<CanvasTurnActivity>;
  readonly linkedWorks: ReadonlyArray<CanvasWorkSummary>;
} {
  const inlineRuns = inlineDesignRunIds(input.entries, input.threadId, input.working);
  const presentRuns = new Set<string>();
  for (const entry of input.entries) {
    if (
      entry.visibility === "local" &&
      entry.sourceThreadId === input.threadId &&
      entry.item.threadId === input.threadId &&
      entry.item.runId
    ) {
      presentRuns.add(entry.item.runId);
    }
  }
  const footerActivities = input.activities.filter(
    (activity) =>
      activity.threadId === input.threadId &&
      !inlineRuns.has(activity.turnId) &&
      presentRuns.has(activity.turnId),
  );
  const coveredWorkIds = new Set(input.activities.map((activity) => activity.workId));
  const orphanWorks = input.linkedWorks.filter((work) => !coveredWorkIds.has(work.id));
  return { activities: footerActivities, linkedWorks: orphanWorks };
}

/**
 * Computes the preview well height for a single-frame card so both landscape desktop frames and
 * tall phone frames sit comfortably inside the chat column.
 */
export function singleFramePreviewHeight(
  frame: Pick<DesignFrame, "width" | "height"> | null,
  wellWidth: number,
): number {
  const width = Math.max(120, wellWidth);
  if (!frame || frame.width <= 0 || frame.height <= 0)
    return Math.round(Math.min(200, width * 0.62));
  const natural = (width * frame.height) / frame.width;
  return Math.round(Math.max(150, Math.min(230, natural)));
}
