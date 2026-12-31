import { matterErrorText } from "../../addons/matterErrorText";
import type { RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { designWorkTokenDeclarations } from "@t3tools/shared/matterDesign/designCanvasTokens";
import { useGT, useLocale, plural, part } from "gt-react";
import { RotateCcwIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Spinner } from "../ui/spinner";
import { toastManager } from "../ui/toast";
import { useCanvasPreviewContext } from "./canvasAssets";
import { openCanvasPane } from "./canvasPaneOpen";
import { useActiveAgentPages } from "./canvasStores";
import {
  invalidateCanvasSummaries,
  runCanvasWrite,
  useCanvasCache,
  useCanvasQuery,
  useCanvasWork,
} from "./canvasWorkCache";
import { CanvasFrameStrip } from "./CanvasFrameStrip";
import { CanvasAgentIndicator } from "./editor/CanvasAgentActivity";
import { MatterDesignScope } from "./MatterDesignScope";
import { useCanvasLibrary } from "./useCanvasLibrary";

/** Restore names the frames it puts back while the list stays readable. */
const MAX_NAMED_FRAMES = 3;

/** One read of a chat's turn cards, shared by every card of that chat. */
function useCanvasTurnActivity(threadId: ThreadId) {
  const connection = useCanvasLibrary();
  return useCanvasQuery(`turns:${threadId}`, (api) => api.turnActivity({ threadId }), {
    enabled: connection.supported,
  });
}

/**
 * One card per agent run and work: the frames it touched on the canvas backdrop, Open (beside
 * this chat) and Restore (the frames as they were before this run). While the run is live and
 * the agent still works on the work, the agent indicator follows the title.
 */
export function CanvasTurnCard({
  threadRef,
  turnId,
  workId,
  workTitle,
  pageId,
  live,
}: {
  threadRef: ScopedThreadRef;
  turnId: string;
  workId: string;
  workTitle: string;
  pageId: string;
  /** The run is the chat's live one. */
  live: boolean;
}) {
  const gt = useGT();
  const locale = useLocale();
  const cache = useCanvasCache();
  const threadId = threadRef.threadId;
  const connection = useCanvasLibrary();
  const query = useCanvasWork(workId, { enabled: connection.supported });
  // The work's fonts and images, so the thumbnails draw text and fills as the canvas does.
  const previewContext = useCanvasPreviewContext(
    workId,
    query.data?.assets,
    query.data ? designWorkTokenDeclarations(query.data) : "",
  );
  const turns = useCanvasTurnActivity(threadId);
  // The `ended` activity event (run settled, or the agent finished designing) clears it.
  const working = useActiveAgentPages(workId).size > 0;
  const [restoring, setRestoring] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const activity = turns.data?.activities.find(
    (item) => item.workId === workId && item.turnId === turnId,
  );
  const page = query.data?.pages.find((item) => item.id === (activity?.pageId ?? pageId));
  const changedIds = new Set([
    ...(activity?.createdFrameIds ?? []),
    ...(activity?.updatedFrameIds ?? []),
  ]);
  const changedFrames = page?.frames.filter((item) => changedIds.has(item.id)) ?? [];
  const fallbackFrame =
    page?.frames.find((item) => item.id === activity?.firstFrameId) ?? page?.frames[0];
  const frames = changedFrames.length > 0 ? changedFrames : fallbackFrame ? [fallbackFrame] : [];
  const created = activity?.createdFrameIds.length ?? 0;
  const updated = activity?.updatedFrameIds.length ?? 0;
  const change =
    created && updated
      ? gt`Created ${{ created }}, updated ${{ updated }} frames`
      : created
        ? gt`${plural(
            { count: created },
            {
              one: part`Created ${{ count: created }} frame`,
              other: part`Created ${{ count: created }} frames`,
            },
          )}`
        : updated
          ? gt`${plural(
              { count: updated },
              {
                one: part`Updated ${{ count: updated }} frame`,
                other: part`Updated ${{ count: updated }} frames`,
              },
            )}`
          : null;
  const summary = activity?.restoredAt
    ? gt`Restored to the previous version`
    : [change, page?.title ?? activity?.pageTitle].filter(Boolean).join(" · ");
  const namedFrames = new Intl.ListFormat(locale, { type: "conjunction" }).format(
    changedFrames.map((item) => item.title),
  );
  const restoreDetail =
    changedFrames.length > 0 && changedFrames.length <= MAX_NAMED_FRAMES
      ? gt`${plural(
          { count: changedFrames.length },
          {
            one: part`${{ frames: namedFrames }} goes back to before this turn. Later edits to it are replaced.`,
            other: part`${{ frames: namedFrames }} go back to before this turn. Later edits to them are replaced.`,
          },
        )}`
      : gt`Put the frames this turn changed back to how they were before it? Later edits to those frames are replaced too.`;
  const open = () => openCanvasPane(threadRef, workId, activity?.pageId ?? pageId);
  const restore = async () => {
    setConfirmOpen(false);
    if (restoring) return;
    setRestoring(true);
    await runCanvasWrite(cache, workId, () => cache.api.restoreTurn({ workId, threadId, turnId }))
      .then(() => invalidateCanvasSummaries(cache))
      .catch((cause: unknown) => {
        toastManager.add({
          type: "error",
          title: gt`Could not save the change. Retry before leaving.`,
          description: matterErrorText(cause),
        });
      });
    setRestoring(false);
  };
  const restoreLabel = gt`Restore previous version`;
  return (
    <div className="group/turn-card" data-canvas-turn-card={workId} data-matter-design-turn-card="">
      <CanvasFrameStrip
        frames={frames}
        context={previewContext}
        onOpenFrame={open}
        frameLabel={(frame) => gt`Open ${{ title: frame.title }}`}
      />
      <div data-matter-design-turn-card-footer="">
        <span data-matter-design-turn-card-title="" className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-xs leading-tight font-medium text-foreground">
            {activity?.workTitle ?? workTitle}
          </span>
          <CanvasAgentIndicator active={live && working} scope="work" />
        </span>
        <span
          data-matter-design-turn-card-summary=""
          className="truncate text-2xs leading-tight text-muted-foreground"
        >
          {summary}
        </span>
        <div data-matter-design-turn-card-actions="" className="flex items-center gap-1">
          {activity?.restorable && !activity.restoredAt && (
            <Popover open={confirmOpen} onOpenChange={setConfirmOpen}>
              <SharedTooltipTrigger
                label={restoreLabel}
                render={
                  <PopoverTrigger
                    disabled={restoring}
                    render={<Button variant="ghost" size="icon-xs" aria-label={restoreLabel} />}
                  />
                }
              >
                {restoring ? <Spinner size="sm" /> : <RotateCcwIcon />}
              </SharedTooltipTrigger>
              <PopoverPopup side="top" align="end" className="w-60">
                <div className="flex flex-col gap-2">
                  <div className="flex flex-col gap-1">
                    <PopoverTitle>{gt`Restore previous version?`}</PopoverTitle>
                    <p className="text-xs leading-snug text-muted-foreground">{restoreDetail}</p>
                  </div>
                  <div className="flex justify-end gap-1">
                    <Button size="xs" variant="ghost" onClick={() => setConfirmOpen(false)}>
                      {gt`Cancel`}
                    </Button>
                    <Button size="xs" disabled={restoring} onClick={() => void restore()}>
                      {gt({ context: "button, puts the frames back" })`Restore`}
                    </Button>
                  </div>
                </div>
              </PopoverPopup>
            </Popover>
          )}
          <Button size="xs" variant="outline" onClick={open}>
            {gt({ context: "button, opens the design beside the chat" })`Open`}
          </Button>
        </div>
      </div>
    </div>
  );
}

function RunCards({
  threadRef,
  runId,
  live,
}: {
  threadRef: ScopedThreadRef;
  runId: RunId;
  live: boolean;
}) {
  const turns = useCanvasTurnActivity(threadRef.threadId);
  const activities = turns.data?.activities.filter((item) => item.turnId === runId) ?? [];
  if (activities.length === 0) return null;
  return (
    <div data-matter-design-turn-cards={live ? "live" : ""}>
      {activities.map((activity) => (
        <CanvasTurnCard
          key={activity.workId}
          threadRef={threadRef}
          turnId={runId}
          workId={activity.workId}
          workTitle={activity.workTitle}
          pageId={activity.pageId}
          live={live}
        />
      ))}
    </div>
  );
}

/** The design cards of one run, in its chat's environment (loaded lazily by the timeline). */
export default function CanvasTurnCards({
  threadRef,
  runId,
  live,
}: {
  threadRef: ScopedThreadRef;
  runId: RunId;
  live: boolean;
}) {
  return (
    <MatterDesignScope environmentId={threadRef.environmentId}>
      <RunCards threadRef={threadRef} runId={runId} live={live} />
    </MatterDesignScope>
  );
}
