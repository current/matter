import { TimelinePendingApprovalRow } from "./TimelinePendingApprovalRow";
import {
  type WorkEntryIconName,
  toolGroupSummaryIconName,
  workEntryIconName,
} from "@t3tools/client-runtime/work-log/entry-icon";
import { WorkLogButton, WorkLogList, WorkLogRow } from "./WorkLog";
import type { ToolActivityIcon } from "@t3tools/contracts/providerRuntime";
import type { WorktreeSetupSnapshot } from "@t3tools/contracts/worktreeSetup";
import {
  liveThoughtLine,
  resolveViewedImageAsset,
  workEntriesViewedImagePaths,
} from "@t3tools/client-runtime/work-log/presentation";
import { resolveWorkGroupScrollAnchor } from "@t3tools/client-runtime/work-log/scroll-anchor";
import { useAssetUrls } from "~/assets/assetUrls";
import { useStableCallback } from "~/hooks/useStableCallback";
import { observeResize } from "~/lib/observeResize";
import { tickTextContent } from "~/lib/tickTextContent";
import { measureShimmer } from "../../lib/matterShimmer";
import { observeVisibleAnimation } from "../../lib/visibleAnimation";
import { MatterLiveText } from "../matter/MatterLiveText";
import { T, useGT, useMessages, plural, part } from "gt-react";
import { memo, use, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { LegendList, type LegendListRef } from "@legendapp/list/react";
import { workEntryDisplayIndicatesToolFailure } from "../../session-logic";
import ChatMarkdown from "../ChatMarkdown";
import { escapeAsterisksOutsideMath } from "~/markdown/wordsHast";
import { assetMediaActionsSource } from "./ChatMarkdownMedia";
import { ChevronDownIcon, ChevronRightIcon, Minimize2Icon, XIcon } from "lucide-react";
import { Button } from "../ui/button";
import { getVirtualizedScrollFadeClassName } from "../ui/scroll-area";
import {
  liveWorkEntryLabel,
  resolveWorkGroupScrollIndex,
  shouldFollowWorkGroupAppend,
  workEntryIsVisibleInGroup,
  type MessagesTimelineRow,
} from "./MessagesTimeline.logic";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Spinner } from "../ui/spinner";
import { WorktreeSetupCard } from "./WorktreeSetupCard";
import { cn } from "~/lib/utils";
import { textDirection, type TextDirection } from "~/textDirection";
import { type TimestampFormat } from "@t3tools/contracts/settings";
import {
  TimelineRowCtx,
  TimelineRowActivityCtx,
  WorkGroupViewCtx,
  type WorkGroupViewedImage,
  type TimelineWorkEntry,
  type TimelineRow,
} from "./timelineRowContext";
import { ProviderStartingIcon } from "./ProviderStartingIcon";
import { TimelineRowTimestamp } from "./TimelineRowParts";
import {
  failedToolIconClassName,
  toolIconAcceptsTint,
  ToolActivityIconView,
} from "./TimelineToolActivityIcon";
import {
  useThreadReadTarget,
  threadReadLabel,
  ThreadReadLabel,
  ReasoningTraceContent,
  SimpleWorkEntryRow,
} from "./TimelineWorkEntryRow";
import {
  sliceThoughtPreviewSource,
  thoughtPreviewDirection,
  thoughtPreviewMarkdown,
} from "./TimelineWorkEntryRow.logic";
import { formatWorkingTimerNow } from "./TimelineWorkGroupRows.logic";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import {
  WORKLOG_DISCLOSURE_CLOSE_MS,
  notePendingApproval,
  useMatterDisclosure,
} from "./matterWorklog.matter";
import { useMcpServerIcon } from "./McpServerIconsContext";

export const WorkGroupSection = memo(function WorkGroupSection({
  anchorKey,
  groupedEntries,
  isExpandedToolGroup,
  headerThoughtId,
  displayLabel,
}: {
  anchorKey: string;
  groupedEntries: Extract<MessagesTimelineRow, { kind: "work" }>["groupedEntries"];
  isExpandedToolGroup: boolean;
  headerThoughtId?: string | undefined;
  displayLabel?: string | undefined;
}) {
  const { workspaceRoot, routeThreadKey } = use(TimelineRowCtx);
  const gt = useGT();
  const nonEmptyEntries = groupedEntries.filter(
    (entry) => entry.itemType !== "reasoning" || workEntryIsVisibleInGroup(entry),
  );

  if (nonEmptyEntries.length === 0) return null;
  if (isExpandedToolGroup && nonEmptyEntries.every((entry) => entry.itemType === "reasoning")) {
    return <ReasoningTraceContent entries={nonEmptyEntries} />;
  }
  if (isExpandedToolGroup) {
    return (
      <ExpandedWorkGroupEntries
        key={`${routeThreadKey}:${anchorKey}`}
        anchorKey={anchorKey}
        entries={nonEmptyEntries}
        groupedEntries={groupedEntries}
        headerThoughtId={headerThoughtId}
        workspaceRoot={workspaceRoot}
      />
    );
  }

  return (
    <section aria-label={gt`Activity`}>
      {nonEmptyEntries.map((workEntry) => (
        <SimpleWorkEntryRow
          key={workEntry.id}
          workEntry={workEntry}
          workspaceRoot={workspaceRoot}
          displayLabel={displayLabel}
        />
      ))}
    </section>
  );
});

function WorkingTimer({ createdAt }: { createdAt: string }) {
  const m = useMessages();
  const { activeThreadEnvironmentId } = use(TimelineRowCtx);
  return (
    <span
      ref={tickTextContent(
        () => formatWorkingTimerNow(createdAt, activeThreadEnvironmentId, m),
        true,
      )}
      data-matter-shimmer-static=""
      className="tabular-nums"
    />
  );
}

const groupedWorkEntryHeight = 28;
const workGroupOverflowAllowance = 2 * groupedWorkEntryHeight;
const workGroupOverflowAllowanceVar = "--work-group-overflow-allowance";

// The thumbnail strip below the group is its own virtualized row, so the gallery an expanded
// entry opens is built from the same entries rather than from the strip's mounted images.
function useWorkGroupViewedImages(
  groupedEntries: ReadonlyArray<TimelineWorkEntry>,
): ReadonlyArray<WorkGroupViewedImage> {
  const { threadRef, workspaceRoot, activeThreadEnvironmentId } = use(TimelineRowCtx);
  const gt = useGT();
  const fallbackName = gt({ context: "fallback name of an image without alt text" })`image`;
  const viewed = threadRef
    ? workEntriesViewedImagePaths(groupedEntries).flatMap((path) => {
        const asset = resolveViewedImageAsset(path, {
          threadId: threadRef.threadId,
          workspaceRoot,
        });
        return asset ? [{ path, asset }] : [];
      })
    : [];
  const environmentId = threadRef?.environmentId ?? activeThreadEnvironmentId;
  const urls = useAssetUrls(
    environmentId,
    viewed.map(({ asset }) => asset.resource),
  );
  return viewed.map(({ path, asset }, index) => {
    const url = urls[index];
    if (!url) return { path, item: null };
    const src = url + asset.srcFragment;
    const name = asset.alt.trim() || fallbackName;
    return {
      path,
      item: {
        src,
        name,
        actionsSource: assetMediaActionsSource({
          environmentId,
          resource: asset.resource,
          kind: "image",
          name: asset.alt || fallbackName,
          src,
          workspaceRoot,
        }),
      },
    };
  });
}

function ExpandedWorkGroupEntries({
  anchorKey,
  entries,
  groupedEntries,
  headerThoughtId,
  workspaceRoot,
}: {
  anchorKey: string;
  entries: TimelineWorkEntry[];
  groupedEntries: ReadonlyArray<TimelineWorkEntry>;
  headerThoughtId: string | undefined;
  workspaceRoot: string | undefined;
}) {
  const { workGroupViewState: viewState } = use(TimelineRowCtx);
  const gt = useGT();
  const [initialScrollIndex] = useState(() =>
    resolveWorkGroupScrollIndex(entries, viewState.scrollPositions.get(anchorKey)),
  );
  const [restoringPosition, setRestoringPosition] = useState(initialScrollIndex !== undefined);
  const listRef = useRef<LegendListRef>(null);
  const [expandedContentHeight, setExpandedContentHeight] = useState(0);
  const [fades, setFades] = useState({ top: false, bottom: false, viewportHeight: 0 });
  const [appendState, setAppendState] = useState({ entries, follow: false });
  // Capture the pre-change edge once per incoming array, before new layout
  // metrics arrive. Edge/viewport changes never turn a status update into a follow.
  if (appendState.entries !== entries) {
    setAppendState({
      entries,
      follow:
        fades.viewportHeight > 0 &&
        shouldFollowWorkGroupAppend(appendState.entries, entries, fades.bottom ? Infinity : 0),
    });
  }

  const viewedImages = useWorkGroupViewedImages(groupedEntries);
  const groupView = {
    state: viewState,
    viewedImages,
    headerThoughtId,
  };
  const updateScrollFades = useStableCallback(() => {
    const element = listRef.current?.getScrollableNode();
    if (!element) return;
    const distanceFromEnd = element.scrollHeight - element.clientHeight - element.scrollTop;
    const viewportHeight = element.clientHeight;
    const top = element.scrollTop > 1;
    const bottom = distanceFromEnd > 1;
    setFades((previous) =>
      previous.top === top &&
      previous.bottom === bottom &&
      previous.viewportHeight === viewportHeight
        ? previous
        : { top, bottom, viewportHeight },
    );
  });

  const handleScroll = () => {
    const state = listRef.current?.getState();
    const position = state && resolveWorkGroupScrollAnchor(state);
    if (position) {
      viewState.scrollPositions.set(anchorKey, {
        entryId: position.rowId,
        offset: position.offsetWithinRow,
      });
    }
    updateScrollFades();
  };

  const handleLoad = () => {
    const list = listRef.current;
    const element = list?.getScrollableNode();
    if (initialScrollIndex && list && element) {
      // Bootstrap can report the restored target before the DOM has applied it.
      // Reconcile once at load, before releasing the measured anchor row.
      const offset = Math.max(
        0,
        Math.min(list.getState().scroll, element.scrollHeight - element.clientHeight),
      );
      if (Math.abs(element.scrollTop - offset) > 1) {
        void list.scrollToOffset({ offset, animated: false });
      }
    }
    setRestoringPosition(false);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the list and its content to set the height limit and scroll fades
  useLayoutEffect(() => {
    const element = listRef.current?.getScrollableNode();
    if (!element) return;
    let hasAllowance = false;
    const setAllowance = (allowed: boolean) => {
      hasAllowance = allowed;
      element.style.setProperty(
        workGroupOverflowAllowanceVar,
        `${allowed ? workGroupOverflowAllowance : 0}px`,
      );
    };
    const overflow = () => element.scrollHeight - element.clientHeight;
    const updateLayout = () => {
      // Fractional zoom can round scrollHeight 1px above clientHeight on content that fits.
      if (!hasAllowance && overflow() <= workGroupOverflowAllowance - 1) setAllowance(true);
      // Content can measure taller with the allowance than without it, so it is checked once
      // applied; otherwise each resize it causes would undo it and the list would never settle.
      if (hasAllowance && overflow() > 1) setAllowance(false);
      updateScrollFades();
    };
    updateLayout();
    const content = element.firstElementChild;
    return observeResize(content ? [element, content] : element, updateLayout);
  }, [updateScrollFades]);

  const renderEntry = ({ item }: { item: TimelineWorkEntry }) => (
    <div className="min-h-7">
      <SimpleWorkEntryRow key={item.id} workEntry={item} workspaceRoot={workspaceRoot} />
    </div>
  );

  const closingExpandedRef = useRef(new Map<string, number>());

  const updateExpandedContentHeight = () => {
    const state = listRef.current?.getState();
    const closing = closingExpandedRef.current;
    const now = performance.now();
    for (const entryId of viewState.expandedEntries) {
      closing.set(entryId, Number.POSITIVE_INFINITY);
    }
    let height = 0;
    for (const [entryId, closedAt] of closing) {
      const open = viewState.expandedEntries.has(entryId);
      if (!open && closedAt === Number.POSITIVE_INFINITY) {
        closing.set(entryId, now);
      }
      const elapsed = open ? 0 : now - closing.get(entryId)!;
      if (state?.indexByKey(entryId) === undefined) {
        if (!open) closing.delete(entryId);
        continue;
      }
      const extra = Math.max(
        0,
        (state.sizes.get(entryId) ?? groupedWorkEntryHeight) - groupedWorkEntryHeight,
      );
      if (!open && (extra === 0 || elapsed > WORKLOG_DISCLOSURE_CLOSE_MS + 100)) {
        closing.delete(entryId);
        continue;
      }
      height += extra;
    }
    setExpandedContentHeight(height);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads expanded row sizes from LegendList's measured state after layout
  useLayoutEffect(updateExpandedContentHeight, [entries, updateExpandedContentHeight]);

  return (
    <WorkGroupViewCtx value={groupView}>
      <WorkLogList>
        <LegendList
          ref={listRef}
          data={entries}
          extraData={workspaceRoot}
          keyExtractor={workEntryKey}
          renderItem={renderEntry}
          estimatedItemSize={groupedWorkEntryHeight}
          drawDistance={240}
          recycleItems
          {...(initialScrollIndex ? { initialScrollIndex } : {})}
          maintainScrollAtEnd={
            appendState.follow ? { animated: false, on: { dataChange: true } } : false
          }
          maintainScrollAtEndThreshold={1 / Math.max(1, fades.viewportHeight)}
          // Measure the restored row even when an intra-row offset puts its
          // estimated bounds outside the list's small bootstrap render window.
          {...(restoringPosition && initialScrollIndex
            ? { alwaysRender: { indices: [initialScrollIndex.index] } }
            : {})}
          maintainVisibleContentPosition
          onLoad={handleLoad}
          onScroll={handleScroll}
          onLayout={updateScrollFades}
          onItemSizeChanged={updateExpandedContentHeight}
          tabIndex={0}
          role="region"
          aria-label={gt`Tool calls`}
          aria-keyshortcuts="Space Shift+Space"
          data-tool-group-scroll
          style={{
            maxHeight: `calc(min(18rem, 50dvh) + ${expandedContentHeight}px + var(${workGroupOverflowAllowanceVar}, 0px))`,
          }}
          className={cn(
            "scrollbar-gutter-stable scroll-py-6 overflow-x-hidden rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70",
            getVirtualizedScrollFadeClassName(fades),
          )}
        />
      </WorkLogList>
    </WorkGroupViewCtx>
  );
}

const workEntryKey = (entry: TimelineWorkEntry) => entry.id;

export function WorkDisclosure({
  expanded,
  loading,
  onToggle,
  agents,
  label,
}: {
  expanded: boolean;
  loading?: boolean;
  onToggle: () => void;
  agents: Extract<TimelineRow, { kind: "turn-fold" }>["agents"];
  label: ReactNode;
}) {
  const gt = useGT();
  const count = agents?.running ?? 0;
  const Chevron = expanded ? ChevronDownIcon : ChevronRightIcon;
  return (
    <button
      type="button"
      aria-expanded={expanded}
      data-scroll-anchor-ignore
      onClick={onToggle}
      aria-busy={loading}
      className="flex min-h-6 min-w-0 cursor-pointer select-none items-center gap-1 rounded-md px-1 text-sm leading-relaxed text-muted-foreground tabular-nums transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
    >
      <span className="inline-flex min-w-0 items-center">
        {label}
        {!expanded && count > 0 ? (
          <>
            <span className="whitespace-pre">{" · "}</span>
            <MatterLiveText
              text={gt`${plural({ count }, { one: part`${{ count }} active agent`, other: part`${{ count }} active agents` })}`}
            />
          </>
        ) : null}
      </span>
      <Chevron className="size-3.5 shrink-0" />
    </button>
  );
}

export function WorkingTimelineRow({
  row,
  phrase,
}: {
  row: Extract<TimelineRow, { kind: "working" }>;
  phrase?: string | null;
}) {
  const { onToggleWorkGroup } = use(TimelineRowCtx);
  const { isCompacting, isPreparingWorktree, backgroundWorktreeSetup, waitingForAccount } =
    use(TimelineRowActivityCtx);
  if (waitingForAccount) {
    return (
      <div
        role="status"
        className="border-b border-border/60 px-1 py-0.5 text-sm leading-6 text-muted-foreground"
      >
        <T>Queued until another agent on this account finishes.</T>
      </div>
    );
  }
  const compacting = row.compacting === true || isCompacting;
  const label = isPreparingWorktree ? (
    <span key="setup" ref={measureShimmer} data-matter-shimmer="" className="inline-block">
      <T>Setting up worktree…</T>
    </span>
  ) : compacting ? (
    <CompactingLabel createdAt={row.createdAt} />
  ) : phrase ? (
    <span className="inline-flex min-w-0 items-baseline gap-1.5">
      <MatterLiveText text={phrase} live />
      {row.createdAt ? <WorkingTimer createdAt={row.createdAt} /> : null}
    </span>
  ) : row.createdAt ? (
    <span key="working-for" ref={measureShimmer} data-matter-shimmer="" className="inline-block">
      <T>
        Working for <WorkingTimer createdAt={row.createdAt} />
      </T>
    </span>
  ) : (
    <span key="working" ref={measureShimmer} data-matter-shimmer="" className="inline-block">
      <T>Working...</T>
    </span>
  );
  const agents = row.agents;
  return (
    <div className="border-b border-border/60 py-0.5 select-none">
      <div
        ref={observeVisibleAnimation}
        className={cn(
          "flex min-w-0 gap-2 text-sm leading-relaxed text-muted-foreground tabular-nums",
          agents ? "min-h-6 items-center" : "h-6 items-center px-1",
        )}
      >
        {agents ? (
          <WorkDisclosure
            label={label}
            expanded={agents.expanded}
            agents={agents}
            onToggle={() => onToggleWorkGroup(agents.groupId)}
          />
        ) : (
          <span className="relative inline-flex min-w-0 whitespace-nowrap">{label}</span>
        )}
        {backgroundWorktreeSetup ? (
          <BackgroundWorktreeSetupChip snapshot={backgroundWorktreeSetup} />
        ) : null}
      </div>
    </div>
  );
}

function BackgroundWorktreeSetupChip({ snapshot }: { snapshot: WorktreeSetupSnapshot }) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const terminalId = snapshot.setupScript?.terminalId ?? null;
  const openTerminal = ctx.onOpenWorktreeSetupTerminal;
  const onOpenTerminal = openTerminal && terminalId ? () => openTerminal(terminalId) : null;
  const scriptName = snapshot.setupScript?.name ?? gt`Setup script`;
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            variant="ghost-muted"
            size="micro"
            className="ml-auto min-w-0 shrink-0"
            aria-label={gt`Background setup is still running: ${{ scriptName }}. Show setup progress.`}
          />
        }
      >
        <Spinner className="size-3 shrink-0" />
        <span className="truncate">
          <T>Background setup</T>
        </span>
      </PopoverTrigger>
      <PopoverPopup side="bottom" align="end" width="lg" padding="compact">
        <WorktreeSetupCard
          environmentId={ctx.activeThreadEnvironmentId}
          snapshot={snapshot}
          embedded
          onCancel={null}
          onWorkLocally={null}
          onOpenTerminal={onOpenTerminal}
        />
      </PopoverPopup>
    </Popover>
  );
}

function CompactingLabel({ createdAt }: { createdAt: string | null }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <Minimize2Icon aria-hidden="true" className="size-3" />
      {createdAt ? (
        <span
          key="compacting-for"
          ref={measureShimmer}
          data-matter-shimmer=""
          className="inline-block"
        >
          <T>
            Compacting for <WorkingTimer createdAt={createdAt} />
          </T>
        </span>
      ) : (
        <span key="compacting" ref={measureShimmer} data-matter-shimmer="" className="inline-block">
          <T>Compacting…</T>
        </span>
      )}
    </span>
  );
}

export function ThinkingTimelineRow({
  row,
  phrase,
}: {
  row: Extract<TimelineRow, { kind: "thinking" }>;
  phrase?: string | null;
}) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const m = useMessages();
  const {
    isCompacting,
    isPreparingWorktree,
    liveAnswerPreview,
    providerStartingLabel,
    providerStarting,
  } = use(TimelineRowActivityCtx);
  if (isPreparingWorktree || isCompacting) return <WorkLogRow label="" />;
  // A failed group keeps this disclosure while an approval waits, but nothing is thinking then.
  const live = ctx.pendingApprovals.size === 0;
  const isStreamingPreview =
    providerStartingLabel === null && row.label === undefined && liveAnswerPreview !== null;
  const label =
    (providerStartingLabel === null ? null : m(providerStartingLabel)) ??
    row.label ??
    liveAnswerPreview ??
    phrase ??
    gt`Thinking`;
  const activity = (
    <LiveActivityRow
      label={label}
      dir={textDirection(label)}
      iconName={row.label === undefined ? "brain" : "bot"}
      iconNode={
        providerStarting === null ? undefined : (
          <ProviderStartingIcon
            environmentId={ctx.activeThreadEnvironmentId ?? null}
            instanceId={providerStarting.instanceId}
            driver={providerStarting.driver}
          />
        )
      }
      active={live}
      swap={!isStreamingPreview}
    />
  );
  const { groupId } = row;
  if (groupId === undefined) return activity;
  return (
    <button
      type="button"
      className="group/live-work flex min-h-6 w-full max-w-full cursor-pointer items-center rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
      aria-expanded={row.expanded === true}
      onClick={() => ctx.onToggleWorkGroup(groupId)}
    >
      {activity}
    </button>
  );
}

function LiveActivityRow({
  label,
  dir,
  iconName,
  iconNode,
  toolIcon,
  failed = false,
  active = false,
  swap = true,
}: {
  label: ReactNode;
  /** The direction of a label the agent wrote. */
  dir?: TextDirection | undefined;
  iconName?: WorkEntryIconName;
  /** Replaces the named icon. */
  iconNode?: ReactNode;
  toolIcon?: ToolActivityIcon | undefined;
  failed?: boolean;
  active?: boolean;
  swap?: boolean;
}) {
  const animated = active && !failed;
  const useLiveText = typeof label === "string" && swap;
  return (
    <div
      ref={animated && !useLiveText ? observeVisibleAnimation : undefined}
      className="relative min-h-6 w-fit max-w-full min-w-0 overflow-hidden rounded-md text-sm leading-relaxed"
    >
      <LiveActivityContent
        label={label}
        dir={dir}
        iconName={iconName}
        iconNode={iconNode}
        toolIcon={toolIcon}
        failed={failed}
        announceFailure={failed}
        active={animated}
        swap={swap}
      />
    </div>
  );
}

function LiveActivityContent({
  label,
  dir,
  iconName,
  iconNode,
  toolIcon,
  failed = false,
  announceFailure = false,
  active = false,
  swap = true,
}: {
  label: ReactNode;
  dir?: TextDirection | undefined;
  iconName: WorkEntryIconName | undefined;
  iconNode?: ReactNode;
  toolIcon?: ToolActivityIcon | undefined;
  failed?: boolean;
  announceFailure?: boolean;
  active?: boolean;
  swap?: boolean;
}) {
  const gt = useGT();
  const showTrailingFailureMark =
    failed && iconName !== undefined && !toolIconAcceptsTint(toolIcon);

  return (
    <WorkLogRow
      icon={
        iconName ? (
          <span
            className={cn(
              "flex size-4 items-center justify-center",
              failed ? failedToolIconClassName : "text-icon-muted",
            )}
            role={announceFailure ? "img" : undefined}
            aria-label={announceFailure ? gt`Tool call failed` : undefined}
          >
            {iconNode ? (
              <span className="flex opacity-70">{iconNode}</span>
            ) : (
              <ToolActivityIconView
                icon={toolIcon}
                fallbackName={iconName}
                active={active}
                className="block size-3.5 shrink-0 stroke-2"
                muted
              />
            )}
          </span>
        ) : null
      }
      label={
        typeof label === "string" && swap ? (
          <span className="block truncate" dir={dir}>
            <MatterLiveText text={label} live={active} />
          </span>
        ) : (
          <span
            ref={active ? measureShimmer : undefined}
            className="block truncate"
            dir={dir}
            data-matter-shimmer={active || undefined}
          >
            {label}
          </span>
        )
      }
      trailing={
        showTrailingFailureMark ? (
          <XIcon aria-hidden className={cn("size-3 shrink-0", failedToolIconClassName)} />
        ) : null
      }
    />
  );
}

export function LiveWorkEntryTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "work-live" }>;
}) {
  const ctx = use(TimelineRowCtx);
  const serverIcon = useMcpServerIcon(row.entry.toolSource?.key);
  const gt = useGT();
  const m = useMessages();
  const threadTarget = useThreadReadTarget(
    row.entry,
    ctx.activeThreadEnvironmentId,
    ctx.threadRef !== null,
  );
  const label = liveWorkEntryLabel(row.entry, ctx.workspaceRoot, row.active, m, ctx.windowsHost);
  const threadLabel = threadReadLabel(label, row.entry, threadTarget, m);

  const item = row.entry.projectedItem?.item;
  const pendingApproval =
    item?.type === "approval_request" ? ctx.pendingApprovals.get(item.requestId) : undefined;
  const thoughtLine =
    !pendingApproval && row.thought
      ? liveThoughtLine(row.thought.detail ?? "", sliceThoughtPreviewSource)
      : "";
  const thoughtDisclosure = useMatterDisclosure(thoughtLine !== "");
  const [lastThoughtLine, setLastThoughtLine] = useState(thoughtLine);
  if (thoughtLine !== "" && thoughtLine !== lastThoughtLine) {
    setLastThoughtLine(thoughtLine);
  }
  if (pendingApproval) {
    notePendingApproval(row.entry.id);
    return <TimelinePendingApprovalRow approval={pendingApproval} />;
  }

  const failed = workEntryDisplayIndicatesToolFailure(row.entry);
  const thoughtIsStatus = thoughtLine !== "" && row.entry === row.thought;
  const shownThoughtLine = thoughtLine || (thoughtDisclosure.present ? lastThoughtLine : "");
  const thoughtPreview =
    !thoughtIsStatus && row.entry.itemType === "reasoning"
      ? sliceThoughtPreviewSource(row.entry.detail ?? label)
      : null;

  return (
    <button
      type="button"
      className={cn(
        "group/live-work flex w-full max-w-full cursor-pointer rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70",
        shownThoughtLine ? "flex-col items-start" : "min-h-6 items-center",
      )}
      aria-label={
        failed
          ? gt`${{ label: `${thoughtLine ? `${thoughtLine} ` : ""}${threadLabel?.text ?? label}` }}, tool call failed`
          : undefined
      }
      aria-expanded={row.expanded}
      onClick={() => ctx.onToggleWorkGroup(row.groupId)}
    >
      {shownThoughtLine ? (
        <div data-matter-thought-line={thoughtDisclosure.phase ?? undefined} className="w-full">
          <div className="min-h-0">
            <WorkLogRow
              icon={
                <span className="flex size-4 items-center justify-center text-icon-muted">
                  <ToolActivityIconView
                    icon={undefined}
                    fallbackName="brain"
                    className="block size-3.5 shrink-0 stroke-2"
                    muted
                  />
                </span>
              }
              label={
                <span
                  className="line-clamp-4 w-fit text-start"
                  dir={textDirection(shownThoughtLine)}
                >
                  <ChatMarkdown
                    inline
                    text={escapeAsterisksOutsideMath(shownThoughtLine)}
                    cwd={ctx.markdownCwd}
                    parseRawHtml={false}
                    extensions={thoughtPreviewMarkdown(gt`Thought`, "text")}
                  />
                </span>
              }
              wrapLabel
            />
          </div>
        </div>
      ) : null}
      <LiveActivityRow
        label={
          thoughtIsStatus ? (
            row.active ? (
              gt`Thinking`
            ) : (
              gt`Thought`
            )
          ) : thoughtPreview !== null ? (
            <ChatMarkdown
              inline
              text={thoughtPreview}
              cwd={ctx.markdownCwd}
              parseRawHtml={false}
              extensions={
                row.active
                  ? thoughtPreviewMarkdown(gt`Thinking`)
                  : thoughtPreviewMarkdown(gt`Thought`)
              }
            />
          ) : threadLabel ? (
            <ThreadReadLabel label={threadLabel} linked={false} />
          ) : (
            label
          )
        }
        dir={thoughtPreview === null ? undefined : thoughtPreviewDirection(thoughtPreview)}
        iconName={workEntryIconName(row.entry)}
        toolIcon={row.entry.toolIcon ?? row.entry.toolSource?.icon ?? serverIcon}
        failed={failed}
        active={row.active}
      />
    </button>
  );
}

export function WorkGroupToggleTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "work-toggle" }>;
}) {
  const ctx = use(TimelineRowCtx);
  const m = useMessages();
  const serverIcon = useMcpServerIcon(row.toolSourceKey);
  return (
    <WorkGroupHeader
      duration={row.durationMs === undefined ? null : formatDuration(row.durationMs, m)}
      label={row.summary}
      iconName={row.toolSurface ?? toolGroupSummaryIconName(row.summaryKind)}
      toolIcon={row.toolIcon ?? serverIcon}
      failed={row.hasFailure}
      expanded={row.expanded}
      createdAt={row.createdAt}
      timestampFormat={ctx.timestampFormat}
      onToggle={() => ctx.onToggleWorkGroup(row.groupId)}
    />
  );
}

function WorkGroupHeader(props: {
  duration: string | null;
  label: string;
  iconName: WorkEntryIconName;
  toolIcon?: ToolActivityIcon | undefined;
  failed?: boolean | undefined;
  expanded: boolean;
  createdAt: string;
  timestampFormat: TimestampFormat;
  onToggle: () => void;
}) {
  const gt = useGT();
  return (
    <WorkLogButton
      data-matter-wl-group
      aria-label={props.failed ? gt`${{ label: props.label }}, tool call failed` : props.label}
      aria-expanded={props.expanded}
      onClick={props.onToggle}
      icon={
        <ToolActivityIconView
          icon={props.toolIcon}
          fallbackName={props.iconName}
          className="size-3.5 shrink-0 stroke-2 text-icon-muted"
          muted
        />
      }
      label={<span className="block truncate">{props.label}</span>}
      trailing={
        <>
          <TimelineRowTimestamp
            createdAt={props.createdAt}
            timestampFormat={props.timestampFormat}
          />
          {props.duration ? <span data-matter-wl-duration>{props.duration}</span> : null}
        </>
      }
    />
  );
}
