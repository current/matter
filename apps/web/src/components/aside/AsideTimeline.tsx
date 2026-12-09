import type { LegendListRef } from "@legendapp/list/react";
import { asideSessionIdOfThread } from "@t3tools/client-runtime/matter/aside";
import { EnvironmentId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import * as Effect from "effect/Effect";
import { Atom } from "effect/reactivity";
import { useGT } from "gt-react";
import { useRef, type ReactNode } from "react";

import { useIncrementalTimelineEntries } from "~/hooks/useIncrementalTimelineEntries";
import { useClientSettings } from "~/hooks/useSettings";
import { useStableCallback } from "~/hooks/useStableCallback";
import { SideThreadsOpenContext } from "~/hooks/useSideThreadTrigger";
import { useTheme } from "~/hooks/useTheme";
import type { ChatMessage } from "~/types";

import { ExpandedImageDialogHost, openExpandedImagePreview } from "../chat/ExpandedImageDialog";
import type { ExpandedImagePreview } from "../chat/ExpandedImagePreview";
import { MatterHostMediaContext } from "../chat/matterHostMedia.matter";
import { MatterToolImagesContext } from "../chat/matterToolImages.matter";
import { MessagesTimeline } from "../chat/MessagesTimeline";
import { ScrollToEndButton } from "../chat/TimelineOverlays";
import type { TurnItemSource } from "../chat/timelineRowContext";
import { useTimelineFollow } from "../chat/useTimelineFollow";
import type { CloudTranscriptRow } from "../cloud/claudeCloudTranscript.logic";
import { useMatterApiConfig } from "../../addons/matterApi";
import { asideHostMediaSource } from "./asideMedia";
import { getAsideTranscriptItem } from "./asideStore";
import { AsideToolImages } from "./AsideToolImages";

// No environment answers to this id, so a row that would ask one for something gets nothing.
const NO_ENVIRONMENT_ID = EnvironmentId.make("guest");
const NO_TURN_DIFFS: ReadonlyArray<never> = [];
const NO_RUNS: ReadonlyArray<never> = [];
const ignore = () => {};

const asideItemDetailAtom = Atom.family((key: string) => {
  const [sessionId, itemId] = JSON.parse(key) as [string, string, string];
  return Atom.make(Effect.sync(() => ({ item: getAsideTranscriptItem(sessionId, itemId) })));
});

const asideTurnItemSource = (sessionId: string): TurnItemSource => ({
  detail: ({ itemId, revision }) =>
    asideItemDetailAtom(JSON.stringify([sessionId, itemId, revision])),
});

/**
 * An Aside chat drawn by the timeline every thread uses. Items have no runs, so live work reads
 * as runless; thread-only actions (fork, revert, reply, diffs) stay absent. Subagent rows open
 * their own Aside chat, and tool screenshots and the files answers embed or link come from the
 * Aside routes.
 */
export function AsideTimeline(props: {
  readonly sessionId: string;
  readonly rows: ReadonlyArray<CloudTranscriptRow>;
  readonly optimisticMessages: ReadonlyArray<ChatMessage>;
  readonly isWorking: boolean;
  readonly workStartedAt: string | null;
  readonly awaitingUser: boolean;
  readonly children: (controls: { readonly scrollToEnd: () => void }) => ReactNode;
}) {
  const { sessionId, isWorking } = props;
  const gt = useGT();
  // No ":" so the timeline finds no environment thread behind the key.
  const threadKey = `aside-${sessionId}`;
  const listRef = useRef<LegendListRef | null>(null);
  const { resolvedTheme } = useTheme();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const turnItemSource = asideTurnItemSource(sessionId);
  const entries = useIncrementalTimelineEntries(threadKey, {
    visibleTurnItems: props.rows,
    optimisticMessages: props.optimisticMessages,
  });
  const follow = useTimelineFollow({
    legendListRef: listRef,
    composerTimelineInset: 0,
    routeThreadKey: threadKey,
    activeThreadKey: threadKey,
    isServerThread: false,
    serverProjection: null,
    threadStatus: "live",
    activeActivityRun: null,
    activeRunningTurnId: null,
    timelineEntries: entries,
    timelineAnchorMessageId: null,
    setTimelineAnchor: ignore,
  });
  const config = useMatterApiConfig();
  const hostMedia = config === null ? null : asideHostMediaSource(config);
  const navigate = useNavigate();
  const openThread = useStableCallback((threadId: string) => {
    const childId = asideSessionIdOfThread(threadId);
    if (childId !== null)
      void navigate({ to: "/aside/$sessionId", params: { sessionId: childId } });
  });
  const expandImage = useStableCallback((preview: ExpandedImagePreview) =>
    openExpandedImagePreview(threadKey, preview, true),
  );
  const renderToolImages = useStableCallback(
    (images: Parameters<typeof AsideToolImages>[0]["images"]) => (
      <AsideToolImages sessionId={sessionId} images={images} onImageExpand={expandImage} />
    ),
  );
  const renderHtmlRender = useStableCallback(() => (
    <p className="chat-content-lane text-xs text-muted-foreground">
      {gt`Open this chat in Aside to see this visual.`}
    </p>
  ));
  return (
    <>
      <div className="relative min-h-0 flex-1">
        <SideThreadsOpenContext value={true}>
          <MatterHostMediaContext value={hostMedia}>
            <MatterToolImagesContext value={renderToolImages}>
              <MessagesTimeline
                listRef={listRef}
                timelineEntries={entries}
                isWorking={isWorking}
                runlessWorkActive={isWorking}
                activeTurnStartedAt={props.workStartedAt}
                awaitingUser={props.awaitingUser ? "input" : null}
                latestRun={null}
                runningRunId={null}
                turnDiffSummaries={NO_TURN_DIFFS}
                runs={NO_RUNS}
                routeThreadKey={threadKey}
                onOpenThread={openThread}
                supportsConversationRollback={false}
                onRevertToTurnCount={ignore}
                isRevertingCheckpoint={false}
                onImageExpand={expandImage}
                renderHtmlRender={renderHtmlRender}
                turnItemSource={turnItemSource}
                activeThreadEnvironmentId={NO_ENVIRONMENT_ID}
                markdownCwd={undefined}
                resolvedTheme={resolvedTheme}
                timestampFormat={timestampFormat}
                workspaceRoot={undefined}
                anchorMessageId={null}
                onAnchorReady={ignore}
                onAnchorSizeChanged={ignore}
                contentInsetEndAdjustment={0}
                emptyPlaceholderInset={0}
                liveFollowEnabled={follow.timelineLiveFollowEnabled}
                onIsAtEndChange={follow.onIsAtEndChangeStable}
                onViewportAttach={follow.attachTimelineViewport}
                onFooterGrow={follow.onTimelineFooterGrowStable}
              />
            </MatterToolImagesContext>
          </MatterHostMediaContext>
        </SideThreadsOpenContext>
        {follow.showScrollToBottom ? (
          <ScrollToEndButton
            summary={null}
            bottom={4}
            onScrollToEnd={() => follow.scrollToEnd(true)}
          />
        ) : null}
      </div>
      {props.children({ scrollToEnd: () => follow.scrollToEnd(true) })}
      <ExpandedImageDialogHost threadKey={threadKey} />
    </>
  );
}
