import type { RunId } from "@t3tools/contracts/baseSchemas";
import { lazy, Suspense, use } from "react";

import { useIsAddonEnabled } from "../../addons/useAddonRegistry";
import type { MessagesTimelineRow } from "../chat/MessagesTimeline.logic";
import {
  TimelineRowActivityCtx,
  TimelineRowCtx,
  type TimelineRowActivityState,
} from "../chat/timelineRowContext";
import { MATTER_DESIGN_ADDON_ID } from "./matterDesignRoutes";

const CanvasTurnCards = lazy(() => import("./CanvasTurnCard"));

/**
 * The run whose design cards a timeline row carries: a finished run's at its last response
 * (where its copy and time show), the live run's just above the working row.
 */
function turnCardRunId(
  row: MessagesTimelineRow,
  placement: "before" | "after",
  activity: Pick<TimelineRowActivityState, "isWorking" | "latestRunId">,
): RunId | null {
  const liveRunId = activity.isWorking ? activity.latestRunId : null;
  if (placement === "before") return row.kind === "working" ? liveRunId : null;
  const runId =
    row.kind === "assistant-meta" ||
    (row.kind === "message" && row.message.role === "assistant" && row.showAssistantMeta)
      ? (row.message.runId ?? null)
      : null;
  return runId === liveRunId ? null : runId;
}

/**
 * One line in the timeline row: the Matter Design cards of the run that row ends, while the
 * add-on is on. The cards and the canvas renderer load only when a run has some.
 */
export function MatterDesignTurnCards({
  row,
  placement,
}: {
  row: MessagesTimelineRow;
  placement: "before" | "after";
}) {
  const enabled = useIsAddonEnabled(MATTER_DESIGN_ADDON_ID);
  const { threadRef } = use(TimelineRowCtx);
  const activity = use(TimelineRowActivityCtx);
  const runId = enabled && threadRef ? turnCardRunId(row, placement, activity) : null;
  if (!runId || !threadRef) return null;
  return (
    <Suspense fallback={null}>
      <CanvasTurnCards threadRef={threadRef} runId={runId} live={placement === "before"} />
    </Suspense>
  );
}
