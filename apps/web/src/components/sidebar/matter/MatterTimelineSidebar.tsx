/* oxlint-disable shadcn/no-unknown-classes -- the `mlf-*`, `mts-*`, `mfs-*` and `mk-*` classes come from the fork stylesheets matter/timeline-feed.css, matter/timeline-sidebar.css, matter/sidebar.css and matter/kit.css, which load outside Tailwind. */
import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { toServerClock } from "@t3tools/client-runtime/clock";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { CLAUDE_CLOUD_DRIVER_KIND } from "@t3tools/contracts/matterClaudeCloudInstances";
import { resolveEnvironmentMachineKind, type ServerProvider } from "@t3tools/contracts/server";
import { foldSearchText } from "@t3tools/shared/path";
import { usageLimitDisplayPercent } from "@t3tools/shared/usageLimits";
import { NeedsYouSidebarRow } from "../../needsYou/NeedsYouSidebarRow";
import { useNeedsYouCount } from "../../needsYou/needsYouStore";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { T, useGT, plural, part } from "gt-react";
import {
  CheckIcon,
  FolderPlusIcon,
  LayersIcon,
  PlusIcon,
  ServerIcon,
  SettingsIcon,
} from "lucide-react";
import {
  Fragment,
  useState,
  type AnimationEvent as ReactAnimationEvent,
  type CSSProperties,
  type ReactNode,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";

import { openCommandPalette } from "../../../commandPaletteBus";
import { openContextMenuFromKeyboard } from "../../../contextMenuSource";
import { useHiddenNavigationEntries } from "../../../hooks/useHiddenNavigationEntries";
import { useClientSettings } from "../../../hooks/useSettings";
import { shortcutLabelForCommand } from "../../../keybindings";
import { observeResize } from "../../../lib/observeResize";
import { readLocalApi } from "../../../localApi";
import { textDirection } from "../../../textDirection";
import {
  useEnvironment,
  useEnvironmentIdentities,
  useEnvironmentMachines,
  useEnvironmentProviders,
  useIssuesSupported,
  usePrimaryEnvironmentId,
  usePullRequestsSupported,
} from "../../../state/environments";
import { useUiStateStore } from "../../../uiStateStore";
import { CloudMachineIcon, EnvironmentMachineIcon } from "../../EnvironmentMachineIcon";
import { providerLogoColor } from "../../chat/ProviderInstanceIcon";
import { ProjectFavicon } from "../../ProjectFavicon";
import { readIssueListPreferences } from "../../issue/issueListPreferences";
import { readPullRequestListPreferences } from "../../pullRequest/pullRequestListPreferences";
import { MenuSearchInput } from "../../ui/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "../../ui/popover";
import { useSidebarMobile } from "../../ui/sidebar";
import { SidebarEnvironmentFilter } from "../SidebarEnvironmentFilter";
import { MatterWorktreeSpaceNotice } from "../../matter/worktreeSpace/MatterWorktreeSpaceNotice";
import { SidebarHostPressureWarning } from "../SidebarHostPressureWarning";
import { SidebarThreadHostPressureIcon } from "../SidebarThreadHostPressure";
import { SidebarProviderUpdatePill } from "../SidebarProviderUpdatePill";
import { SidebarThreadUndoNotice } from "../SidebarThreadUndoNotice";
import { SidebarUpdateArchitectureWarning } from "../SidebarUpdatePill";
import { useNavigateToMainApp } from "../mainAppLocation";
import { useActiveRowReveal, type SidebarRouteReveal } from "../routeReveal";
import { MatterAsideFoot } from "./MatterAsideCrew";
import {
  MatterBrandMenu,
  MatterCrew,
  MatterMenuItem,
  MatterMenuPopup,
  MatterMenuRadioItem,
  MatterProviderMark,
  MatterUpdateNotice,
  useCrewBots,
} from "./MatterRailParts";
import {
  formatResetLabel,
  indexChildrenByParent,
  parentsWithNeedsChild,
  pickUsageMeters,
  subagentStatus,
  type MatterChildItem,
  type MatterListFilter,
  type MatterUsageMeter,
} from "./matterFinalSidebar.logic";
import {
  buildTimelineSections,
  compactAge,
  effectiveTimelineGrouping,
  emptyTimelineSettledSection,
  firstTimelineRows,
  isTimelineSectionOpen,
  moveInOrder,
  timelineProjectExpandKey,
  timelineProjectSectionId,
  timelineRowDensity,
  timelineRowState,
  shortTimelineBranchLabel,
  type MatterTimelineNeedsKind,
  type MatterTimelineRowState,
  type MatterTimelineSection,
} from "@t3tools/client-runtime/matter/timeline-feed";
import type { MatterPullRequestState, MatterThreadItem } from "./matterSidebar.logic";
import { MatterTip } from "./MatterSidebarParts";
import {
  useMatterHiddenUsageMeters,
  useMatterInboxProjectFilter,
  useMatterProjectOrder,
  useMatterProjectSort,
  useMatterSubagentStepAlign,
  useMatterTimelineGrouping,
  useMatterTimelineSort,
  useMatterTimelineSubagents,
} from "./matterSidebarStore";
import {
  BoardGlyph,
  BranchGlyph,
  ChecklistGlyph,
  ChevronDownGlyph,
  ChevronGlyph,
  ClockGlyph,
  CloseGlyph,
  ComposeGlyph,
  FolderPlusGlyph,
  GearGlyph,
  HelpGlyph,
  InboxGlyph,
  MoreGlyph,
  OrchestrateGlyph,
  PinGlyph,
  PullRequestClosedGlyph,
  PullRequestMergedGlyph,
  PullRequestOpenGlyph,
  SearchGlyph,
  SortGlyph,
  SpinnerGlyph,
  StalledGlyph,
  SubagentConnectorGlyph,
  TargetGlyph,
  WaitingGlyph,
  WorktreeGlyph,
} from "./MatterTimelineIcons";
import {
  activeSubagentCounts,
  activeSubagentsByParent,
  compactWindowLabel,
  needsYouRows,
  usageMeterTone,
  workspaceKind,
  type MatterTimelineSort,
} from "./matterTimelineSidebar.logic";
import type {
  MatterSidebarModel,
  MatterSidebarProject,
  MatterSidebarRowModel,
} from "./useMatterSidebarModel";
import {
  MatterRowTitle,
  menuAnchorOf,
  renameTriggers,
  useMatterPinnedDrag,
} from "./MatterSidebarActions.matter";
import { warmThreadOnPress } from "./matterThreadPressPrefetch";
import {
  MatterUsagePopover,
  usageAccountsFor,
  useMatterUsageAmount,
} from "./MatterUsagePopover.matter";
import { useMatterSettledShelf } from "./useMatterSettledShelf";
import { JumpHintBadge } from "../SidebarThreadRow";
import {
  matterNavigationOrder,
  timelineSectionRows,
  timelineSubagentRows,
} from "./matterThreadNavigation.logic";
import { useMatterQuietSidebar } from "./matterQuietSidebar";
import { useTimelineFolds } from "./matterTimelineFolds";
import { MatterTimelineViewChoices, useTimelineViewLabels } from "./MatterTimelineViewMenu.matter";
import { useMatterReorderDrag } from "./useMatterReorderDrag";
import { attachSidebarRowMotion, onTimelineSubRowAnimationEnd } from "./matterSidebarMotion";
import { useMatterThreadAdvance } from "./useMatterThreadAdvance";
import { useMatterThreadShortcuts } from "./useMatterThreadShortcuts";
import { useMatterNoActivity } from "./useMatterNoActivity";
import {
  attachPresenceMotion,
  endWithoutAnimation,
  type MatterPresencePhase,
  useMatterPresence,
} from "../../../lib/matterPresence";
import { MatterLiveText } from "../../matter/MatterLiveText";
import { MatterStatusText } from "../../matter/MatterStatusText";
import { useMatterLiveActivity } from "../../../hooks/useMatterLiveActivity";
import { MatterSubagentStepText } from "./MatterTimelineSubagentStep.matter";
import { SharedTooltipTrigger } from "../../ui/shared-tooltip";
import { shortenSubagentTitle } from "./matterSubagentShortTitle";
import { DesignGlyph, MatterDesignNavItem } from "../../matterDesign/matterDesignEntry";

const ALL_ACTIVITY = "__all__";
const NO_ROWS: ReadonlyArray<MatterThreadItem> = [];
const NO_CHILDREN: ReadonlyArray<MatterChildItem> = [];
const METER_LIMIT = 5;
/** A project lists this many rows until it is asked for the rest; other long groups page. */
const PROJECT_ROWS = 5;
const GROUP_ROWS = 25;
const PROJECT_DRAG_TYPE = "application/x-matter-project";
const NO_SUBAGENT_COUNTS: ReadonlyMap<string, number> = new Map();
const ROW_FOCUS_STOPS =
  "button.mts-hit, button.mts-fold, button.mlf-elsewhere, button.mlf-show-more, button.mfs-hit, a.mfs-hit, a.mfs-row, a.mcb-row, a.mcb-hit, button.mcb-more, a.mcb-head-link, button.mcb-head-fold";

const PR_GLYPH: Record<MatterPullRequestState, typeof PullRequestOpenGlyph> = {
  open: PullRequestOpenGlyph,
  draft: PullRequestOpenGlyph,
  merged: PullRequestMergedGlyph,
  closed: PullRequestClosedGlyph,
};

type GT = ReturnType<typeof useGT>;
/** Syncs top/bottom scroll fade data attributes without React state updates during scroll. */
function observeScrollFade(element: HTMLDivElement | null) {
  if (element === null) return;
  let frame = 0;
  const sync = () => {
    frame = 0;
    const scrolledTop = element.scrollTop > 1;
    const scrolledBottom = element.scrollTop + element.clientHeight < element.scrollHeight - 1;
    element.toggleAttribute("data-scrolled-top", scrolledTop);
    element.toggleAttribute("data-scrolled-bottom", scrolledBottom);
  };
  const scheduleSync = () => {
    if (frame !== 0) return;
    frame = requestAnimationFrame(sync);
  };
  sync();
  element.addEventListener("scroll", scheduleSync, { passive: true });
  const stopResize = observeResize(element, scheduleSync);
  const mutation =
    typeof MutationObserver === "undefined"
      ? null
      : new MutationObserver(() => {
          scheduleSync();
        });
  mutation?.observe(element, { childList: true, subtree: true });
  return () => {
    if (frame !== 0) {
      cancelAnimationFrame(frame);
      frame = 0;
    }
    element.removeEventListener("scroll", scheduleSync);
    stopResize();
    mutation?.disconnect();
  };
}

/** Up, Down, Home and End walk the rows and section folds, like a native source list. */
function moveRowFocus(event: ReactKeyboardEvent<HTMLDivElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const { key, target } = event;
  if (key !== "ArrowDown" && key !== "ArrowUp" && key !== "Home" && key !== "End") return;
  if (!(target instanceof HTMLElement) || !target.matches(ROW_FOCUS_STOPS)) return;
  const stops = [...event.currentTarget.querySelectorAll<HTMLElement>(ROW_FOCUS_STOPS)].filter(
    (stop) => !stop.closest("[inert]"),
  );
  const next =
    key === "Home"
      ? stops[0]
      : key === "End"
        ? stops.at(-1)
        : stops[stops.indexOf(target) + (key === "ArrowDown" ? 1 : -1)];
  if (next === undefined) return;
  event.preventDefault();
  next.focus();
}

export function needsLabel(kind: MatterTimelineNeedsKind, gt: GT, count = 1): string {
  switch (kind) {
    case "decision":
      return gt({
        context: "an orchestrator thread's lead is waiting for the user to decide",
      })`${plural(
        { count },
        { one: part`${{ count }} decision`, other: part`${{ count }} decisions` },
      )}`;
    case "approval":
      return gt({ context: "a thread is waiting for the user to approve an action" })`Approval`;
    case "input":
      return gt({ context: "a thread is waiting for the user to answer a question" })`Question`;
    case "blocked":
      return gt({
        context: "a thread's agent stopped on something it was not allowed to do",
      })`Blocked`;
    case "limited":
      return gt({ context: "a thread stopped at its provider's usage limit" })`Usage limit`;
    case "subagent":
      return gt({ context: "one of a thread's subagents is waiting for the user" })`Subagent`;
    case "request":
      return gt({ context: "a guest of a thread is waiting for its owner" })`Guest`;
  }
}

function sectionLabel(
  section: MatterTimelineSection,
  nowMs: number,
  gt: GT,
  groupName: string | null,
): string {
  switch (section.kind) {
    case "needs":
      return gt`Needs you`;
    case "pinned":
      return gt`Pinned`;
    case "working":
      return gt({
        context: "threads whose agents are working or waiting on background work",
      })`Active`;
    case "today":
      return gt`Today`;
    case "yesterday":
      return gt`Yesterday`;
    case "week":
      return gt`Previous 7 days`;
    case "days30":
      return gt`Previous 30 days`;
    case "month": {
      const month = new Date(section.monthStartMs ?? nowMs);
      return new Intl.DateTimeFormat(
        undefined,
        month.getFullYear() === new Date(nowMs).getFullYear()
          ? { month: "long" }
          : { month: "long", year: "numeric" },
      ).format(month);
    }
    case "unread":
      return gt({ context: "sidebar section: finished threads nobody has opened" })`New replies`;
    case "review":
      return gt({ context: "sidebar section: threads with an open pull request" })`In review`;
    case "rest":
      return gt({ context: "sidebar section: threads that need nothing" })`Everything else`;
    case "project":
      return groupName ?? gt`No project`;
    case "machine":
      return groupName ?? gt`Unknown machine`;
    case "all":
      return gt({ context: "sidebar section: every thread in one list" })`Threads`;
    case "snoozed":
      return gt({ context: "sidebar section" })`Snoozed`;
    case "settled":
      return gt({ context: "sidebar section" })`Settled`;
  }
}

/** What a screen reader hears after a row's title: everything its two lines show. */
function subagentCountLabel(count: number, gt: GT): string {
  return gt`${plural(
    { count },
    { one: part`${{ count }} subagent running`, other: part`${{ count }} subagents running` },
  )}`;
}

function noActivityLabel(gt: GT): string {
  return gt({ context: "thread status: agent has sent nothing" })`No activity`;
}

function rowSummary(
  item: MatterThreadItem,
  state: MatterTimelineRowState,
  subagentCount: number,
  quietFor: string | null,
  gt: GT,
): string {
  const parts: string[] = [];
  switch (state.tone) {
    case "needs":
      parts.push(gt`Needs you: ${{ reason: needsLabel(state.kind, gt, state.count) }}`, state.age);
      break;
    case "running":
      if (quietFor === null) {
        if (item.preparing === true) {
          parts.push(
            item.preparingWorktree === true
              ? gt({ context: "AI status" })`Setting up worktree`
              : gt`Setting up`,
          );
          if (state.elapsed !== "") parts.push(state.elapsed);
        } else {
          parts.push(gt`Working for ${{ duration: state.elapsed }}`);
        }
      } else {
        parts.push(noActivityLabel(gt), quietFor);
      }
      break;
    case "background":
      parts.push(gt`Waiting on background work for ${{ duration: state.elapsed }}`);
      break;
    case "failed":
      parts.push(gt`Failed`);
      if (state.age !== "") parts.push(state.age);
      break;
    case "idle":
      if (item.machineAway === true) parts.push(gt`Disconnected`);
      if (item.unread) parts.push(gt`Unread`);
      if (state.age !== "") parts.push(state.age);
      break;
  }
  if (subagentCount > 0) parts.push(subagentCountLabel(subagentCount, gt));
  if (item.projectName !== null) parts.push(item.projectName);
  if (item.providerName !== null) parts.push(item.providerName);
  if (item.branch !== null) parts.push(gt`Branch ${{ branch: item.branch }}`);
  if (item.pullRequest !== null) {
    parts.push(gt`Pull request #${{ number: item.pullRequest.number }}`);
  }
  return parts.join(", ");
}

/** The accessible id for a row's summary; thread keys only hold id-safe characters. */
const summaryId = (key: string) => `mlf-desc-${key}`;

interface TimelineRowContext {
  readonly subagents: ReadonlyMap<string, ReadonlyArray<MatterChildItem>>;
  /** Running subagents per thread, counted on its row while they aren't nested under it. */
  readonly subagentCounts: ReadonlyMap<string, number>;
  readonly needsChildParents: ReadonlySet<string>;
  /** The row to highlight when the open thread is a subagent the list doesn't show. */
  readonly hiddenActiveParent: string | null;
  /** The open thread when it is a finished subagent, which still gets a row under its thread. */
  readonly openFinishedChild: MatterChildItem | null;
  /** The row a folded section still shows: the open thread, or the thread its subagent runs under. */
  readonly openRowKey: string | null;
  readonly expandedSubagents: ReadonlySet<string>;
  readonly toggleSubagents: (parentKey: string) => void;
  readonly sort: MatterTimelineSort;
  /** The list shows one project, so rows lead with their provider instead of its icon. */
  readonly projectScoped: boolean;
  readonly showRowMenuButton: boolean;
  readonly revealActiveRow: (row: HTMLElement | null, rowKey: string) => (() => void) | undefined;
  readonly projectByKey: ReadonlyMap<string, MatterSidebarProject>;
  /** Jump shortcut labels by row while the jump modifier is held. */
  readonly jumpLabels: ReadonlyMap<string, string> | null;
}

type TimelineSubagentContext = Pick<
  TimelineRowContext,
  "jumpLabels" | "showRowMenuButton" | "revealActiveRow"
>;

function hasNativeContextMenu(): boolean {
  return (
    typeof window !== "undefined" && window.desktopBridge !== undefined && readLocalApi() != null
  );
}

function openRowContextMenu(
  event: ReactMouseEvent,
  model: MatterSidebarRowModel,
  item: MatterThreadItem,
) {
  event.preventDefault();
  model.actions.openThreadMenu(item, menuAnchorOf(event));
}

function TimelineProjectIcon({
  project,
  onOpen,
  onMenu,
}: {
  project: MatterSidebarProject;
  onOpen: () => void;
  onMenu: (event: ReactMouseEvent) => void;
}) {
  return (
    <MatterTip label={project.name} side="top">
      <span className="mlf-proj-icon" onClick={onOpen} onContextMenu={onMenu}>
        <ProjectFavicon project={project.group} className="size-3.5" />
      </span>
    </MatterTip>
  );
}

type TimelineMarkKind = "needs" | "quiet" | "running" | "background" | "failed" | "unread";

function renderStatusMark(kind: TimelineMarkKind) {
  switch (kind) {
    case "needs":
      return <span className="mts-need" aria-hidden />;
    case "quiet":
      return <StalledGlyph className="mlf-wait" />;
    case "running":
      return <SpinnerGlyph className="mts-spin" />;
    case "background":
      return <WaitingGlyph className="mlf-wait" />;
    case "failed":
      return <span className="mts-fail" aria-hidden />;
    case "unread":
      return <span className="mts-unread" aria-hidden />;
  }
}

function TimelineStatusMark({
  kind,
  hold = false,
}: {
  kind: TimelineMarkKind | null;
  hold?: boolean;
}) {
  const [shown, setShown] = useState(kind);
  const [leaving, setLeaving] = useState<TimelineMarkKind | null>(null);
  const [swaps, setSwaps] = useState(0);
  if (kind !== shown && !hold) {
    setLeaving(shown);
    setShown(kind);
    setSwaps(swaps + 1);
  }
  if (shown === null && leaving === null) return null;
  return (
    <span className="mlf-mark" data-tone={shown ?? leaving ?? undefined}>
      {leaving !== null ? (
        <span
          key={`out:${swaps}`}
          ref={(element) => endWithoutAnimation(element, "mlf-mark-out", () => setLeaving(null))}
          className="mlf-mark-item mlf-mark-out"
          data-tone={leaving}
          aria-hidden
          onAnimationEnd={(event) => {
            if (event.animationName === "mlf-mark-out") setLeaving(null);
          }}
        >
          {renderStatusMark(leaving)}
        </span>
      ) : null}
      {shown !== null ? (
        <span
          key={`in:${swaps}`}
          className={swaps > 0 ? "mlf-mark-item mlf-mark-in" : "mlf-mark-item"}
          data-tone={shown}
        >
          {renderStatusMark(shown)}
        </span>
      ) : null}
    </span>
  );
}

/** Picks out what one row shows, so a change to another row leaves `TimelineRowView` alone. */
function TimelineRow({
  model,
  item,
  density,
  context,
  projectNamed,
  leaving = false,
}: {
  model: MatterSidebarModel;
  item: MatterThreadItem;
  density: "full" | "compact";
  context: TimelineRowContext;
  /** The row's section is its project, so it leads with its provider and leaves the name out. */
  projectNamed: boolean;
  leaving?: boolean;
}) {
  const projectScoped = context.projectScoped || projectNamed;
  const active = item.key === model.activeThreadKey;
  const holdsActive = context.hiddenActiveParent === item.key;
  const revealKey = leaving ? null : active ? item.key : holdsActive ? model.activeThreadKey : null;
  return (
    <TimelineRowView
      model={{ renamingKey: model.renamingKey, actions: model.actions }}
      nowMs={model.nowMs}
      item={item}
      density={density}
      leaving={leaving}
      active={active}
      holdsActive={holdsActive}
      childNeedsYou={context.needsChildParents.has(item.key)}
      sort={context.sort}
      revealKey={revealKey}
      revealActiveRow={revealKey === null ? null : context.revealActiveRow}
      jumpLabel={leaving ? undefined : context.jumpLabels?.get(item.key)}
      subagentsRunning={context.subagentCounts.get(item.key) ?? 0}
      projectScoped={projectScoped}
      project={
        projectScoped || item.projectKey === null
          ? undefined
          : context.projectByKey.get(item.projectKey)
      }
      showRowMenuButton={context.showRowMenuButton}
    />
  );
}

function TimelineRowView({
  model,
  nowMs,
  item,
  density,
  leaving,
  active,
  holdsActive,
  childNeedsYou,
  sort,
  revealKey,
  revealActiveRow,
  jumpLabel,
  subagentsRunning,
  projectScoped,
  project,
  showRowMenuButton,
}: {
  model: MatterSidebarRowModel;
  nowMs: number;
  item: MatterThreadItem;
  density: "full" | "compact";
  leaving: boolean;
  active: boolean;
  holdsActive: boolean;
  childNeedsYou: boolean;
  sort: MatterTimelineSort;
  revealKey: string | null;
  revealActiveRow: TimelineRowContext["revealActiveRow"] | null;
  jumpLabel: string | undefined;
  subagentsRunning: number;
  projectScoped: boolean;
  project: MatterSidebarProject | undefined;
  showRowMenuButton: boolean;
}) {
  const gt = useGT();
  const state = timelineRowState(item, { childNeedsYou, sort, nowMs });
  const kind = workspaceKind(item);
  const pr = item.pullRequest;
  const PrGlyph = pr === null ? null : PR_GLYPH[pr.state];
  const cloud = item.cloud != null;
  const launching = item.launching === true;
  const preparing = item.preparing === true;
  const quietSince = useMatterNoActivity(
    item.ref,
    !leaving && state.tone === "running" && !cloud && !preparing,
  );
  const quietFor =
    quietSince === null
      ? null
      : compactAge(quietSince, toServerClock(item.ref.environmentId, nowMs));
  const subagentCount =
    state.tone === "running" || state.tone === "background" ? subagentsRunning : 0;
  // A quiet run's count stays in its summary: "+3" after No activity reads as activity.
  const subagentTail =
    subagentCount > 0 && quietFor === null ? (
      <MatterTip label={subagentCountLabel(subagentCount, gt)} side="top">
        <span
          className="mlf-sub-count"
          data-matter-status-follow=""
          onClick={() => model.actions.openThread(item)}
        >
          <MatterStatusText text={`+${subagentCount}`} live={!leaving} hold={leaving} />
        </span>
      </MatterTip>
    ) : null;
  const l1Tight =
    state.tone === "running" ||
    state.tone === "background" ||
    (state.tone === "failed" && density === "compact");
  const l1Text =
    state.tone === "running" ? (
      <span className="mlf-st" data-tone={quietFor !== null ? "quiet" : "running"}>
        {quietFor ?? state.elapsed}
      </span>
    ) : state.tone === "background" ? (
      <span className="mlf-st" data-tone="background">
        {state.elapsed}
      </span>
    ) : state.tone === "failed" && density === "compact" ? (
      <span className="mlf-st" data-tone="failed">
        {gt`Failed`}
      </span>
    ) : state.age !== "" ? (
      <span className="mts-age">{state.age}</span>
    ) : null;
  const markKind: TimelineMarkKind | null =
    state.tone === "needs"
      ? "needs"
      : state.tone === "running"
        ? quietFor !== null
          ? "quiet"
          : "running"
        : state.tone === "background"
          ? "background"
          : state.tone === "failed"
            ? "failed"
            : item.unread
              ? "unread"
              : null;
  const liveStep = useMatterLiveActivity(
    // A cloud session nobody has opened has no thread to read a step from.
    !leaving &&
      !cloud &&
      density === "full" &&
      state.tone === "running" &&
      quietFor === null &&
      !preparing
      ? item.ref
      : null,
    item.title,
  );
  const preparingLabel =
    item.preparingWorktree === true
      ? gt({ context: "AI status" })`Setting up worktree`
      : gt`Setting up`;
  const l2State =
    state.tone === "needs"
      ? { tone: "needs", text: needsLabel(state.kind, gt, state.count), live: false }
      : state.tone === "failed"
        ? { tone: "failed", text: gt`Failed`, live: false }
        : state.tone === "running"
          ? quietFor === null
            ? {
                tone: "running",
                text:
                  liveStep ??
                  (preparing
                    ? preparingLabel
                    : gt({ context: "a thread's agent is running now" })`Working`),
                live: true,
              }
            : { tone: "quiet", text: noActivityLabel(gt), live: false }
          : state.tone === "background"
            ? {
                tone: "background",
                text: gt({
                  context: "a thread's agent resumes by itself once its background work ends",
                })`Waiting`,
                live: true,
              }
            : item.machineAway === true
              ? { tone: "quiet", text: gt`Disconnected`, live: false }
              : null;
  // The closed sidebar's rail shows this pin with the project's icon, so a list scoped to one
  // project, whose rows lead with the provider, has no glyph in common with it.
  const railPin =
    item.pinned &&
    !leaving &&
    !item.settled &&
    !item.snoozed &&
    (project !== undefined || item.projectKey === null);
  return (
    <div
      ref={
        revealKey !== null && revealActiveRow !== null
          ? (row) => revealActiveRow(row, revealKey)
          : undefined
      }
      className="mts-row mlf-row"
      data-matter-timeline-row={item.key}
      data-density={density}
      data-state={state.tone}
      data-active={active || holdsActive ? "" : undefined}
      data-unread={item.unread ? "" : undefined}
      data-pinned={item.pinned ? "" : undefined}
      onContextMenu={launching ? undefined : (event) => openRowContextMenu(event, model, item)}
      onKeyDown={launching ? undefined : openContextMenuFromKeyboard}
    >
      <button
        type="button"
        className="mts-hit"
        aria-label={item.title}
        aria-describedby={leaving ? undefined : summaryId(item.key)}
        aria-current={active && !leaving ? "page" : undefined}
        onClick={() => model.actions.openThread(item)}
        onPointerDown={
          cloud || launching ? undefined : (event) => warmThreadOnPress(event, item.ref)
        }
        {...renameTriggers(model, item)}
      />
      <span id={leaving ? undefined : summaryId(item.key)} className="sr-only">
        {[rowSummary(item, state, subagentCount, quietFor, gt), liveStep]
          .filter(Boolean)
          .join(", ")}
      </span>
      <span className="mts-l1">
        <span
          className="mts-pi"
          data-matter-morph-id={railPin ? `thread:${item.key}` : undefined}
          aria-hidden
        >
          {project !== undefined ? (
            <TimelineProjectIcon
              project={project}
              onOpen={() => model.actions.openThread(item)}
              onMenu={(event) => {
                event.preventDefault();
                event.stopPropagation();
                model.actions.openProjectMenu(project.key, menuAnchorOf(event));
              }}
            />
          ) : (
            <MatterProviderMark driver={item.driver} />
          )}
        </span>
        <MatterRowTitle model={model} item={item} className="mts-t" />
        {!cloud && !launching ? <SidebarThreadHostPressureIcon {...item.ref} /> : null}
        {cloud || item.driver === CLAUDE_CLOUD_DRIVER_KIND ? (
          <CloudMachineIcon className="mts-goal" role="img" aria-label={gt`Claude Cloud`} />
        ) : null}
        {item.interactionMode === "goal" ? (
          <TargetGlyph className="mts-goal" role="img" aria-label={gt`Goal mode`} />
        ) : null}
        {item.orchestrator === true ? (
          <OrchestrateGlyph className="mts-goal" role="img" aria-label={gt`Orchestrate`} />
        ) : null}
        {item.pinned ? <PinGlyph className="mts-pin" role="img" aria-label={gt`Pinned`} /> : null}
        {density === "compact" && pr !== null && PrGlyph !== null ? (
          <span className="mts-pr mlf-pr-mark" data-state={pr.state}>
            <PrGlyph role="img" aria-label={`#${pr.number}`} />
          </span>
        ) : null}
        {jumpLabel !== undefined ? (
          <JumpHintBadge label={jumpLabel} />
        ) : (
          <span className="mlf-l1-end" data-gap={l1Tight ? "tight" : "wide"} aria-hidden>
            {l1Text}
            <TimelineStatusMark kind={markKind} hold={leaving} />
          </span>
        )}
        {showRowMenuButton && !launching ? (
          <button
            type="button"
            className="mts-more"
            aria-label={gt`Actions for ${{ title: item.title }}`}
            aria-haspopup="menu"
            onClick={(event) => {
              event.stopPropagation();
              model.actions.openThreadMenu(item, event.currentTarget);
            }}
          >
            <MoreGlyph />
          </button>
        ) : null}
      </span>
      {density === "full" ? (
        <span className="mts-l2" aria-hidden>
          {project !== undefined && item.driver !== null ? (
            <span className="mts-pi mlf-l2-provider">
              <MatterProviderMark driver={item.driver} />
            </span>
          ) : null}
          {!projectScoped ? (
            <span className="mts-proj">{item.projectName ?? gt`No project`}</span>
          ) : null}
          {/* A cloud session's branch is a generated name: it gives way to the state word. */}
          {item.branch !== null && !(cloud && state.tone !== "idle") ? (
            <MatterTip
              label={kind === "worktree" ? gt`Worktree · ${{ branch: item.branch }}` : item.branch}
              side="top"
            >
              <span
                className="mts-br"
                data-matter-workspace={kind}
                onClick={() => model.actions.openThread(item)}
              >
                {kind === "worktree" ? <WorktreeGlyph /> : <BranchGlyph />}
                <span>{shortTimelineBranchLabel(item.branch, item.projectName)}</span>
              </span>
            </MatterTip>
          ) : kind === "worktree" ? (
            <WorktreeGlyph className="mts-mi" data-matter-workspace="worktree" />
          ) : null}
          {l2State !== null ? (
            <span className="mlf-st" data-tone={l2State.tone} data-matter-status-scope="">
              <MatterStatusText
                text={l2State.text}
                live={l2State.live && !leaving}
                hold={leaving}
                band
                data-matter-status-follow=""
              />
              {subagentTail}
            </span>
          ) : pr !== null && PrGlyph !== null ? (
            <span className="mts-pr" data-state={pr.state}>
              <PrGlyph />
              {`#${pr.number}`}
            </span>
          ) : null}
        </span>
      ) : null}
    </div>
  );
}

function TimelineSubagent({
  parentEnvironmentId,
  model,
  nowMs,
  activeThreadKey,
  item,
  context,
  presence,
  onPresenceEnd,
}: {
  model: MatterSidebarRowModel;
  nowMs: number;
  activeThreadKey: string | null;
  parentEnvironmentId: EnvironmentId;
  item: MatterChildItem;
  context: TimelineSubagentContext;
  presence?: MatterPresencePhase;
  onPresenceEnd?: (phase: MatterPresencePhase) => void;
}) {
  const gt = useGT();
  const active = item.key === activeThreadKey;
  const status = subagentStatus(item, nowMs);
  const leaving = presence === "exit";
  const jumpLabel = context.jumpLabels?.get(item.key);
  const statusText =
    status.tone === "needs"
      ? gt`Needs you: ${{ reason: needsLabel(item.needsKind ?? "request", gt) }}`
      : status.tone === "running"
        ? gt`Working for ${{ duration: status.age }}`
        : status.tone === "failed"
          ? gt`Failed`
          : gt`Done`;
  const liveStep = useMatterLiveActivity(
    !leaving && status.tone === "running" ? item.ref : null,
    item.title,
  );
  const step =
    status.tone === "needs"
      ? needsLabel(item.needsKind ?? "request", gt)
      : status.tone === "running"
        ? (liveStep ??
          gt({ context: "a subagent is working; its current step is unknown" })`Working`)
        : status.tone === "failed"
          ? gt`Failed`
          : gt`Done`;
  const remote = item.ref.environmentId !== parentEnvironmentId;
  const host = useEnvironment(remote ? item.ref.environmentId : null);
  const inCloud = item.driver === CLAUDE_CLOUD_DRIVER_KIND;
  const runningOn = inCloud
    ? gt`Running on ${{ label: gt`Claude Cloud` }}`
    : remote
      ? gt`Running on ${{ label: host?.label ?? item.ref.environmentId }}`
      : null;
  const shortTitle = shortenSubagentTitle(item.title);
  return (
    <li
      ref={(row) => {
        const stopMotion = attachSidebarRowMotion(
          row,
          presence,
          "mts-sub-open",
          "mts-sub-close",
          onPresenceEnd,
        );
        const stopReveal = active ? context.revealActiveRow(row, item.key) : undefined;
        if (stopMotion === undefined && stopReveal === undefined) return undefined;
        return () => {
          stopMotion?.();
          stopReveal?.();
        };
      }}
      className="mts-sub"
      data-matter-timeline-subagent={item.key}
      data-active={active ? "" : undefined}
      data-presence={presence === "steady" ? undefined : presence}
      inert={leaving || undefined}
      onAnimationEnd={(event) => onTimelineSubRowAnimationEnd(event, presence, onPresenceEnd)}
      onContextMenu={(event) => openRowContextMenu(event, model, item)}
      onKeyDown={openContextMenuFromKeyboard}
    >
      <SharedTooltipTrigger
        label={runningOn ? `${item.title} · ${runningOn}` : item.title}
        disabled={runningOn === null && shortTitle === item.title}
        side="right"
        render={
          <button
            type="button"
            className="mts-hit"
            aria-label={item.title}
            aria-describedby={summaryId(item.key)}
            aria-current={active ? "page" : undefined}
            onClick={() => model.actions.openThread(item)}
            onPointerDown={(event) => warmThreadOnPress(event, item.ref)}
            {...renameTriggers(model, item)}
          />
        }
      />
      <span id={summaryId(item.key)} className="sr-only">
        {[statusText, liveStep, item.providerName, runningOn]
          .filter((part) => part !== null)
          .join(", ")}
      </span>
      <SubagentConnectorGlyph className="mts-conn" />
      {runningOn !== null && (
        <EnvironmentMachineIcon
          aria-hidden
          kind={inCloud ? "cloud" : resolveEnvironmentMachineKind(host?.serverConfig ?? null)}
          className={`pointer-events-none size-3 shrink-0 ${active ? "text-(--mts-secondary)" : "text-(--mts-muted)"}`}
        />
      )}
      <MatterRowTitle model={model} item={item} displayTitle={shortTitle} className="mts-st" />
      <SidebarThreadHostPressureIcon {...item.ref} />
      <MatterSubagentStepText
        text={step}
        live={status.tone === "running" && !leaving}
        tone={status.tone}
        hold={leaving}
      />
      {context.showRowMenuButton ? (
        <button
          type="button"
          className="mts-more"
          aria-label={gt`Actions for ${{ title: item.title }}`}
          aria-haspopup="menu"
          onClick={(event) => {
            event.stopPropagation();
            model.actions.openThreadMenu(item, event.currentTarget);
          }}
        >
          <MoreGlyph />
        </button>
      ) : null}
      {jumpLabel !== undefined ? (
        <span className="mts-sm" aria-hidden>
          <JumpHintBadge label={jumpLabel} />
        </span>
      ) : null}
    </li>
  );
}

/** Picks out one row's subagents, as `TimelineRow` does for the row. */
function TimelineSubagents({
  model,
  parent,
  context,
}: {
  model: MatterSidebarModel;
  parent: MatterThreadItem;
  context: TimelineRowContext;
}) {
  return (
    <TimelineSubagentList
      model={{ renamingKey: model.renamingKey, actions: model.actions }}
      nowMs={model.nowMs}
      activeThreadKey={model.activeThreadKey}
      parent={parent}
      active={context.subagents.get(parent.key) ?? NO_CHILDREN}
      openFinished={
        context.openFinishedChild?.ancestorKey === parent.key ? context.openFinishedChild : null
      }
      expanded={context.expandedSubagents.has(parent.key)}
      jumpLabels={context.jumpLabels}
      showRowMenuButton={context.showRowMenuButton}
      revealActiveRow={context.revealActiveRow}
      toggleSubagents={context.toggleSubagents}
    />
  );
}

function TimelineSubagentList({
  model,
  nowMs,
  activeThreadKey,
  parent,
  active,
  openFinished,
  expanded,
  jumpLabels,
  showRowMenuButton,
  revealActiveRow,
  toggleSubagents,
}: TimelineSubagentContext & {
  model: MatterSidebarRowModel;
  nowMs: number;
  activeThreadKey: string | null;
  parent: MatterThreadItem;
  active: ReadonlyArray<MatterChildItem>;
  openFinished: MatterChildItem | null;
  expanded: boolean;
  toggleSubagents: (parentKey: string) => void;
}) {
  const gt = useGT();
  const context: TimelineSubagentContext = { jumpLabels, showRowMenuButton, revealActiveRow };
  const { rows, hiddenCount } = timelineSubagentRows(active, {
    expanded,
    activeThreadKey,
  });
  const children = openFinished === null ? rows : [...rows, openFinished];
  const presence = useMatterPresence(children, (child) => child.key);
  const moreLabel =
    hiddenCount > 0
      ? expanded
        ? gt`Show fewer`
        : gt`${{ count: hiddenCount }} more running`
      : null;
  const [lastMore, setLastMore] = useState<{
    readonly label: string;
    readonly expanded: boolean;
    readonly count: number;
  }>(() => ({ label: moreLabel ?? "", expanded, count: hiddenCount }));
  if (
    moreLabel !== null &&
    (moreLabel !== lastMore.label ||
      expanded !== lastMore.expanded ||
      hiddenCount !== lastMore.count)
  ) {
    setLastMore({ label: moreLabel, expanded, count: hiddenCount });
  }
  const morePresence = useMatterPresence(hiddenCount > 0 ? ["more"] : [], (key) => key);
  if (presence.entries.length === 0 && morePresence.entries.length === 0) {
    return null;
  }
  const moreEntry = morePresence.entries[0] ?? null;
  const moreLeaving = moreEntry?.phase === "exit";
  const shownMoreLabel = moreLabel ?? lastMore.label;
  const shownMoreExpanded = moreLabel !== null ? expanded : lastMore.expanded;
  const shownMoreCount = moreLabel !== null ? hiddenCount : lastMore.count;
  return (
    <ul role="list" className="mlf-subs" aria-label={gt`Subagents of ${{ title: parent.title }}`}>
      {presence.entries.map((entry) => (
        <TimelineSubagent
          parentEnvironmentId={parent.ref.environmentId}
          key={entry.key}
          model={model}
          nowMs={nowMs}
          activeThreadKey={activeThreadKey}
          item={entry.item}
          context={context}
          presence={entry.phase}
          onPresenceEnd={(phase) =>
            phase === "exit" ? presence.exited(entry.key) : presence.entered(entry.key)
          }
        />
      ))}
      {moreEntry !== null ? (
        <li
          key="more"
          ref={(row) =>
            attachSidebarRowMotion(row, moreEntry.phase, "mts-sub-open", "mts-sub-close", (phase) =>
              phase === "exit"
                ? morePresence.exited(moreEntry.key)
                : morePresence.entered(moreEntry.key),
            )
          }
          className="mts-sub mlf-more"
          data-presence={moreEntry.phase === "steady" ? undefined : moreEntry.phase}
          inert={moreLeaving || undefined}
          onAnimationEnd={(event) =>
            onTimelineSubRowAnimationEnd(event, moreEntry.phase, (phase) =>
              phase === "exit"
                ? morePresence.exited(moreEntry.key)
                : morePresence.entered(moreEntry.key),
            )
          }
        >
          <button
            type="button"
            className="mts-hit"
            aria-expanded={shownMoreExpanded}
            aria-label={
              shownMoreExpanded
                ? gt`Show fewer subagents`
                : gt`${plural({ count: shownMoreCount }, { one: part`Show ${{ count: shownMoreCount }} more running subagent`, other: part`Show ${{ count: shownMoreCount }} more running subagents` })}`
            }
            onClick={() => toggleSubagents(parent.key)}
          />
          <SubagentConnectorGlyph className="mts-conn" />
          <MatterLiveText className="mts-st" text={shownMoreLabel} hold={moreLeaving} />
          <ChevronGlyph className="mts-cr" />
        </li>
      ) : null}
    </ul>
  );
}

const MAX_AROUND_FOLD_ROWS = 24;

function onSectionRowAnimationEnd(
  event: ReactAnimationEvent<HTMLLIElement>,
  phase: MatterPresencePhase,
  key: string,
  entered: (key: string) => void,
  exited: (key: string) => void,
) {
  if (event.target !== event.currentTarget) return;
  if (phase === "exit" && event.animationName === "mlf-row-close") {
    exited(key);
  } else if (phase === "enter" && event.animationName === "mlf-row-open") {
    entered(key);
  }
}

function TimelineSectionList({
  id,
  model,
  section,
  rows,
  context,
  footer,
  inert = false,
  foldGen = 0,
  aroundFold = null,
  keptKey = null,
  onAroundFoldEnd,
}: {
  id: string;
  model: MatterSidebarModel;
  section: MatterTimelineSection;
  rows: ReadonlyArray<MatterThreadItem>;
  context: TimelineRowContext;
  footer: ReactNode;
  inert?: boolean;
  foldGen?: number;
  aroundFold?: "opening" | "closing" | null;
  keptKey?: string | null;
  onAroundFoldEnd?: (() => void) | undefined;
}) {
  const presence = useMatterPresence(rows, (item) => item.key);
  const [seenGen, setSeenGen] = useState(foldGen);
  if (foldGen !== seenGen) {
    setSeenGen(foldGen);
    for (const entry of presence.entries) {
      if (entry.phase === "enter") presence.entered(entry.key);
      else if (entry.phase === "exit") presence.exited(entry.key);
    }
  }
  const pinnedDrag = useMatterPinnedDrag(
    model,
    section.kind === "pinned" && !inert ? rows : NO_ROWS,
  );
  if (presence.entries.length === 0 && footer === null) return null;
  const firstFoldRowKey =
    aroundFold !== null
      ? (presence.entries.find((entry) => entry.key !== keptKey)?.key ?? null)
      : null;
  const aroundFoldAnimation = aroundFold === "closing" ? "mlf-fold-close" : "mlf-fold-open";
  return (
    <ul id={id} role="list" className="mts-rows mlf-rows" data-density={section.density}>
      {presence.entries.map((entry) => {
        const foldRow = aroundFold !== null && entry.key !== keptKey ? aroundFold : undefined;
        const leaving = entry.phase === "exit" || foldRow === "closing";
        const isFirstFoldRow = foldRow !== undefined && entry.key === firstFoldRowKey;
        const density = timelineRowDensity(section, entry.item, {
          nowMs: model.nowMs,
          sort: context.sort,
        });
        return (
          <li
            key={entry.key}
            ref={(element) => {
              if (foldRow !== undefined) {
                if (entry.phase === "enter") presence.entered(entry.key);
                return attachPresenceMotion(
                  element,
                  foldRow === "opening" ? "open" : "close",
                  aroundFoldAnimation,
                  isFirstFoldRow ? onAroundFoldEnd : undefined,
                );
              }
              return attachSidebarRowMotion(
                element,
                entry.phase,
                "mlf-row-open",
                "mlf-row-close",
                (phase) =>
                  phase === "exit" ? presence.exited(entry.key) : presence.entered(entry.key),
              );
            }}
            data-presence={
              foldRow !== undefined || entry.phase === "steady" ? undefined : entry.phase
            }
            data-fold-row={foldRow}
            data-row-density={section.density === "mixed" ? density : undefined}
            inert={leaving || undefined}
            onAnimationEnd={(event) => {
              if (isFirstFoldRow && event.target === event.currentTarget) {
                if (event.animationName === aroundFoldAnimation) onAroundFoldEnd?.();
                return;
              }
              onSectionRowAnimationEnd(
                event,
                entry.phase,
                entry.key,
                presence.entered,
                presence.exited,
              );
            }}
            {...(leaving ? {} : pinnedDrag(entry.item))}
          >
            <div className="mlf-row-slot">
              <TimelineRow
                model={model}
                item={entry.item}
                density={density}
                projectNamed={section.kind === "project"}
                context={context}
                leaving={leaving || inert}
              />
              <TimelineSubagents model={model} parent={entry.item} context={context} />
            </div>
          </li>
        );
      })}
      {footer}
    </ul>
  );
}

type ProjectDrag = ReturnType<ReturnType<typeof useMatterReorderDrag>>;

/** What a project or machine section adds to its header. */
interface TimelineGroupHeader {
  readonly name: string | null;
  readonly icon: ReactNode;
  /** Its chats waiting under Needs you, which a folded project still shows. */
  readonly needs: boolean;
  readonly onNewThread?: () => void;
  readonly onMenu?: (event: ReactMouseEvent) => void;
  /** Present while projects are ordered by hand. */
  readonly drag?: ProjectDrag;
  readonly onMove?: (step: -1 | 1) => void;
}

function TimelineSection({
  model,
  section,
  all: everyRow,
  open,
  onToggle,
  context,
  group = null,
  count: totalCount,
  footer: lastRow,
}: {
  model: MatterSidebarModel;
  /** With the rows it lists while open, which may be the first few of `all`. */
  section: MatterTimelineSection;
  all?: ReadonlyArray<MatterThreadItem>;
  open: boolean;
  onToggle: () => void;
  context: TimelineRowContext;
  group?: TimelineGroupHeader | null;
  /** The header's count when the section holds more than its local rows. */
  count?: number;
  /** A last row inside the open list, such as Show more. */
  footer?: ReactNode;
}) {
  const gt = useGT();
  const label = sectionLabel(section, model.nowMs, gt, group?.name ?? null);
  const all = everyRow ?? section.items;
  const count = totalCount ?? all.length;
  const footer = lastRow ?? null;
  const rows = timelineSectionRows(section.items, open, context.openRowKey);
  // A project's key can hold a path, and `aria-controls` splits on spaces.
  const listId = `mlf-section-${encodeURIComponent(section.id)}`;
  const hiddenUnread = !open && all.some((item) => item.unread && !rows.includes(item));
  const hiddenNeeds = !open && group !== null && group.needs;
  const hiddenWork =
    !open &&
    group !== null &&
    all.some((item) => item.attention === "running" && !rows.includes(item));
  const keptRow =
    context.openRowKey !== null && section.items.some((item) => item.key === context.openRowKey);
  const [fold, setFold] = useState<{
    readonly open: boolean;
    readonly phase: "steady" | "opening" | "closing";
    readonly mode: "whole" | "around";
    readonly gen: number;
  }>(() => ({ open, phase: "steady", mode: "whole", gen: 0 }));

  let currentFold = fold;
  if (open !== fold.open) {
    const hasContent = section.items.length > 0 || footer !== null;
    if (!hasContent) {
      currentFold = { open, phase: "steady", mode: "whole", gen: fold.gen + 1 };
    } else if (!keptRow) {
      currentFold = {
        open,
        phase: open ? "opening" : "closing",
        mode: "whole",
        gen: fold.gen,
      };
    } else if (section.items.length > 1 && section.items.length <= MAX_AROUND_FOLD_ROWS) {
      currentFold = {
        open,
        phase: open ? "opening" : "closing",
        mode: "around",
        gen: fold.gen + 1,
      };
    } else {
      currentFold = { open, phase: "steady", mode: "whole", gen: fold.gen + 1 };
    }
    setFold(currentFold);
  }

  const finishFold = (phase: "opening" | "closing") =>
    setFold((previous) => {
      if (previous.phase !== phase) return previous;
      return {
        ...previous,
        phase: "steady",
        mode: "whole",
        gen: phase === "closing" ? previous.gen + 1 : previous.gen,
      };
    });

  const wholeFold = currentFold.mode === "whole" && currentFold.phase !== "steady";
  const aroundFold =
    currentFold.mode === "around" && currentFold.phase !== "steady" ? currentFold.phase : null;
  const wholeFoldAnimation = currentFold.phase === "closing" ? "mlf-fold-close" : "mlf-fold-open";
  const shownRows = currentFold.phase === "closing" ? section.items : rows;
  const shownFooter =
    open || (currentFold.phase === "closing" && currentFold.mode === "whole") ? footer : null;
  const bodyOpen = shownRows.length > 0 || shownFooter !== null || open;

  return (
    <section
      aria-label={label}
      data-matter-timeline-section={section.id}
      data-kind={section.kind}
      {...group?.drag?.target}
    >
      <h3
        className="mts-sec mlf-sec"
        data-kind={section.kind}
        onContextMenu={group?.onMenu}
        {...group?.drag?.source}
      >
        {section.foldable ? (
          <button
            type="button"
            className="mts-fold"
            aria-label={[
              hiddenUnread
                ? gt`${{ label }}, ${{ count }}, has unread threads`
                : `${label}, ${count}`,
              ...(hiddenNeeds ? [gt`Needs you`] : []),
              ...(hiddenWork ? [gt({ context: "a thread's agent is running now" })`Working`] : []),
            ].join(", ")}
            aria-keyshortcuts={group?.onMove ? "Alt+ArrowUp Alt+ArrowDown" : undefined}
            aria-expanded={open}
            aria-controls={rows.length > 0 || footer !== null ? listId : undefined}
            onClick={onToggle}
            onKeyDown={(event) => {
              const step = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : null;
              if (!event.altKey || step === null || !group?.onMove) return;
              event.preventDefault();
              group.onMove(step);
              // The move puts the header back in the page, which drops its focus.
              const header = event.currentTarget;
              requestAnimationFrame(() => {
                header.focus();
                header.scrollIntoView({ block: "nearest" });
              });
            }}
          >
            {group?.icon}
            <span className={group === null ? undefined : "mlf-group-name"}>{label}</span>
            <span className="mlf-count">{count}</span>
            {hiddenNeeds ? <span className="mts-need" aria-hidden /> : null}
            {hiddenWork ? <SpinnerGlyph className="mts-spin" /> : null}
            {hiddenUnread ? <span className="mts-unread mlf-fold-unread" aria-hidden /> : null}
            <ChevronGlyph className="mts-cr" />
          </button>
        ) : (
          // Only Needs you never folds. Its button holds the count, which takes in more than chats.
          <span>{label}</span>
        )}
        {group?.onNewThread ? (
          <button
            type="button"
            className="mfs-crew-act mlf-sec-add"
            aria-label={
              section.groupKey === null
                ? gt`New thread without a project`
                : gt`New thread in ${{ project: label }}`
            }
            onClick={group.onNewThread}
          >
            <PlusIcon aria-hidden />
          </button>
        ) : null}
      </h3>
      {bodyOpen ? (
        <div
          ref={(element) => {
            const phase = wholeFold && currentFold.phase !== "steady" ? currentFold.phase : null;
            return attachPresenceMotion(
              element,
              phase === "opening" ? "open" : phase === "closing" ? "close" : null,
              wholeFoldAnimation,
              phase !== null ? () => finishFold(phase) : undefined,
            );
          }}
          className="mlf-fold-body"
          data-fold={wholeFold ? currentFold.phase : undefined}
          inert={(wholeFold && currentFold.phase === "closing") || undefined}
          onAnimationEnd={(event) => {
            if (
              wholeFold &&
              currentFold.phase !== "steady" &&
              event.target === event.currentTarget &&
              event.animationName === wholeFoldAnimation
            ) {
              finishFold(currentFold.phase);
            }
          }}
        >
          <div className="mlf-fold-inner">
            <TimelineSectionList
              id={listId}
              model={model}
              section={section}
              rows={shownRows}
              context={context}
              footer={shownFooter}
              inert={wholeFold && currentFold.phase === "closing"}
              foldGen={currentFold.gen}
              aroundFold={aroundFold}
              keptKey={keptRow ? context.openRowKey : null}
              onAroundFoldEnd={aroundFold !== null ? () => finishFold(aroundFold) : undefined}
            />
          </div>
        </div>
      ) : null}
    </section>
  );
}

function meterTip(
  meter: MatterUsageMeter,
  nowMs: number,
  gt: GT,
  showUsed: boolean,
  spoken = false,
): string {
  const tone = usageMeterTone(meter.usedPercent);
  const displayed = usageLimitDisplayPercent(meter.remainingPercent, showUsed);
  const amount = showUsed
    ? tone === "critical"
      ? gt`${{ percent: displayed }}% used, at the limit`
      : tone === "warn"
        ? gt`${{ percent: displayed }}% used, close to the limit`
        : gt`${{ used: displayed }}% used`
    : tone === "critical"
      ? gt`${{ percent: displayed }}% left, at the limit`
      : tone === "warn"
        ? gt`${{ percent: displayed }}% left, close to the limit`
        : gt`${{ remaining: displayed }}% left`;
  const soon = formatResetLabel(meter.resetsAt, nowMs);
  const window = spoken ? meter.windowLabel : compactWindowLabel(meter.windowLabel);
  const head = `${meter.accountName} · ${window} · ${amount}`;
  return soon === null ? head : `${head} · ${gt`Resets in ${{ duration: soon }}`}`;
}

/** Every provider's tightest limit in one row; each opens its provider's limits. */
function TimelineMeters({
  meters,
  providers,
  nowMs,
  onOpen,
}: {
  meters: ReadonlyArray<MatterUsageMeter>;
  providers: ReadonlyArray<ServerProvider>;
  nowMs: number;
  onOpen: () => void;
}) {
  const gt = useGT();
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const amount = useMatterUsageAmount();
  if (meters.length === 0) return null;
  return (
    <div
      className="mts-use mlf-use-row"
      role="group"
      aria-label={gt`Usage limits`}
      style={{ "--mlf-meters": Math.min(meters.length, 4) } as CSSProperties}
    >
      {meters.map((meter) => {
        const accounts = usageAccountsFor(providers, meter);
        const displayed = usageLimitDisplayPercent(meter.remainingPercent, showUsed);
        const button = (
          <button
            type="button"
            className="mts-m"
            onClick={accounts.length === 0 ? onOpen : undefined}
            data-tone={usageMeterTone(meter.usedPercent)}
            aria-label={meterTip(meter, nowMs, gt, showUsed, true)}
          >
            <span className="mts-mh">
              <span
                className="mts-pi"
                data-monochrome={providerLogoColor(meter.driver) === null ? "" : undefined}
              >
                <MatterProviderMark driver={meter.driver} />
              </span>
              <span className="mts-v">{amount(meter.remainingPercent)}</span>
            </span>
            <span className="mts-tr" aria-hidden>
              <i style={{ width: `${displayed}%` }} />
            </span>
          </button>
        );
        return accounts.length === 0 ? (
          <Fragment key={meter.key}>{button}</Fragment>
        ) : (
          <MatterUsagePopover
            key={meter.key}
            providers={accounts}
            nowMs={nowMs}
            onOpenUsage={onOpen}
            trigger={button}
          />
        );
      })}
    </div>
  );
}

const PROJECT_SEARCH_THRESHOLD = 8;

function ProjectScopeMenu({
  scopeName,
  projectFilter,
  projects,
  needsByProject,
  onSelectProject,
  onAddProject,
  onOpenSettings,
}: {
  scopeName: string;
  projectFilter: string | null;
  projects: MatterSidebarModel["projects"];
  needsByProject: ReadonlyMap<string, number>;
  onSelectProject: (next: string | null) => void;
  onAddProject: () => void;
  onOpenSettings: () => void;
}) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const searchable = projects.length > PROJECT_SEARCH_THRESHOLD;
  const needle = foldSearchText(query.trim());
  const allActivityLabel = gt`All activity`;
  const showAllActivity = needle === "" || foldSearchText(allActivityLabel).includes(needle);
  const visibleProjects =
    needle === ""
      ? projects
      : projects.filter((project) => foldSearchText(project.name).includes(needle));
  const items = (
    <>
      <div className="mlf-scope-list">
        <MenuPrimitive.RadioGroup
          value={projectFilter ?? ALL_ACTIVITY}
          onValueChange={(value: string) => onSelectProject(value === ALL_ACTIVITY ? null : value)}
        >
          {showAllActivity ? (
            <MatterMenuRadioItem
              value={ALL_ACTIVITY}
              label={
                <span className="mlf-menu-proj">
                  <LayersIcon aria-hidden className="size-3.5 text-muted-foreground" />
                  <span>{allActivityLabel}</span>
                </span>
              }
            />
          ) : null}
          {visibleProjects.map((project) => {
            const waiting = needsByProject.get(project.key) ?? 0;
            return (
              <MatterMenuRadioItem
                key={project.key}
                value={project.key}
                label={
                  <span className="mlf-menu-proj">
                    <ProjectFavicon project={project.group} className="size-3.5" />
                    <span>{project.name}</span>
                  </span>
                }
                hint={
                  waiting > 0 ? (
                    <span
                      className="mlf-menu-needs"
                      aria-label={gt`Needs you: ${{ count: waiting }}`}
                    >
                      {waiting}
                    </span>
                  ) : null
                }
              />
            );
          })}
          {!showAllActivity && visibleProjects.length === 0 ? (
            <MenuPrimitive.Item className="mk-menu-item" disabled>
              <span className="mk-menu-text">{gt`No matching projects`}</span>
            </MenuPrimitive.Item>
          ) : null}
        </MenuPrimitive.RadioGroup>
      </div>
      <MenuPrimitive.Separator className="mk-menu-sep" />
      <MatterMenuItem
        icon={
          <>
            <span className="mlf-menu-gap" aria-hidden />
            <FolderPlusIcon aria-hidden />
          </>
        }
        label={gt`Add project`}
        onClick={onAddProject}
      />
      <MatterMenuItem
        icon={
          <>
            <span className="mlf-menu-gap" aria-hidden />
            <SettingsIcon aria-hidden />
          </>
        }
        label={gt`Project settings`}
        onClick={onOpenSettings}
      />
    </>
  );
  const menu = (
    <MenuPrimitive.Root
      onOpenChange={(open) => {
        if (!open) setQuery("");
      }}
    >
      <MenuPrimitive.Trigger
        className="mts-scope"
        aria-label={gt`Activity scope: ${{ scope: scopeName }}`}
      >
        <span>{scopeName}</span>
        <ChevronDownGlyph className="mts-cr" />
      </MenuPrimitive.Trigger>
      <MatterMenuPopup className="mlf-scope-menu">
        {searchable ? (
          <MenuSearchInput
            autoFocus
            render={<MenuPrimitive.Input />}
            dir={textDirection(query) ?? "auto"}
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            placeholder={gt`Find a project`}
            aria-label={gt`Find a project`}
          />
        ) : null}
        {searchable ? (
          <MenuPrimitive.List className="mlf-scope-body">{items}</MenuPrimitive.List>
        ) : (
          <div className="mlf-scope-body">{items}</div>
        )}
      </MatterMenuPopup>
    </MenuPrimitive.Root>
  );
  return searchable ? (
    <MenuPrimitive.FilterProvider filter={null} autoHighlight>
      {menu}
    </MenuPrimitive.FilterProvider>
  ) : (
    menu
  );
}

/**
 * The feed leads with what waits on you and what is working, rows lead with their project's icon
 * and say what they wait on or how long they have run, older threads drop to one line under dated
 * folds, and a thread's subagents stay to a few rows.
 */
export function MatterTimelineSidebar({
  model,
  routeReveal,
}: {
  model: MatterSidebarModel;
  routeReveal?: SidebarRouteReveal | undefined;
}) {
  const gt = useGT();
  const needsYouCount = useNeedsYouCount();
  const [hiddenEntries] = useHiddenNavigationEntries();
  const issuesSupported = useIssuesSupported();
  const pullRequestsSupported = usePullRequestsSupported();
  const navigate = useNavigate();
  const navigateToMainApp = useNavigateToMainApp();
  const pathname = useLocation({ select: (location) => location.pathname });
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const { items, children, projects, activeThreadKey, nowMs, keybindings, actions } = model;
  const [storedProjectFilter, setProjectFilter] = useMatterInboxProjectFilter();
  const environments = useEnvironmentIdentities();
  const machines = useEnvironmentMachines();
  const excludedIds = useUiStateStore((state) => state.sidebarExcludedEnvironmentIds);
  const excludedEnvironmentIds = new Set(excludedIds);
  const selectedCount = environments.filter(
    ({ environmentId }) => !excludedEnvironmentIds.has(environmentId),
  ).length;
  const filteredEnvironments = selectedCount < environments.length;
  const changeEnvironmentFilter = (next: ReadonlySet<EnvironmentId>) => {
    const selectedProject = projects.find((project) => project.key === storedProjectFilter);
    if (selectedProject?.group.memberProjectRefs.every((ref) => next.has(ref.environmentId))) {
      setProjectFilter(null);
    }
    useUiStateStore.setState({ sidebarExcludedEnvironmentIds: [...next] });
  };
  const [sort, setSort] = useMatterTimelineSort();
  const [showSubagents, setShowSubagents] = useMatterTimelineSubagents();
  const [subagentStepAlign] = useMatterSubagentStepAlign();
  const [folds, setFolds] = useTimelineFolds();
  const [savedGrouping, setGrouping] = useMatterTimelineGrouping();
  const [projectSort, setProjectSort] = useMatterProjectSort();
  const [projectOrder, setProjectOrder] = useMatterProjectOrder();
  const viewLabels = useTimelineViewLabels();
  const [groupPages, setGroupPages] = useState<ReadonlyMap<string, number>>(new Map());
  const [filter, setFilter] = useState<MatterListFilter>("all");
  const [expandedSubagents, setExpandedSubagents] = useState<ReadonlySet<string>>(new Set());
  const [fallbackReveal] = useState<SidebarRouteReveal>(() => ({
    observedKey: null,
    pendingKey: null,
  }));
  const revealActiveRow = useActiveRowReveal(routeReveal ?? fallbackReveal, activeThreadKey);
  const crew = useCrewBots();
  const primaryId = usePrimaryEnvironmentId();
  const providers = useEnvironmentProviders();
  const [hiddenMeters] = useMatterHiddenUsageMeters();
  const meters = pickUsageMeters(
    primaryId === null ? [] : (providers.get(primaryId) ?? []),
    METER_LIMIT,
    hiddenMeters,
  );

  const closeMobile = () => {
    if (isMobile) setOpenMobile(false);
  };
  const go = (to: () => void) => {
    closeMobile();
    to();
  };
  const projectFilter =
    storedProjectFilter !== null && projects.some((project) => project.key === storedProjectFilter)
      ? storedProjectFilter
      : null;
  const needsChildParents = parentsWithNeedsChild(indexChildrenByParent(children));
  const subagents = activeSubagentsByParent(children, showSubagents);
  const subagentCounts = showSubagents ? NO_SUBAGENT_COUNTS : activeSubagentCounts(children);
  const grouping = effectiveTimelineGrouping(savedGrouping, {
    projectScoped: projectFilter !== null,
    machineCount: environments.length,
  });
  const feed = buildTimelineSections(items, {
    nowMs,
    sort,
    projectFilter,
    filter,
    needsChildParents,
    grouping,
    projectSort,
    projectOrder,
    pinnedProjects: new Set(
      projects.flatMap((project) =>
        project.group.pinned ? [timelineProjectSectionId(project.key)] : [],
      ),
    ),
    machineOrder: environments
      .toSorted(
        (left, right) =>
          Number(right.environmentId === primaryId) - Number(left.environmentId === primaryId),
      )
      .map(({ environmentId }) => environmentId),
  });
  const settledSection =
    feed.find((section) => section.kind === "settled") ?? emptyTimelineSettledSection(grouping);
  const settledOpen = isTimelineSectionOpen(settledSection, folds);
  const settledShelf = useMatterSettledShelf({
    items: settledSection.items,
    projects,
    projectFilter,
    open: settledOpen && filter === "all",
    activeThreadKey,
  });
  const sections =
    filter === "all" && settledShelf.total > 0 && !feed.includes(settledSection)
      ? [...feed, settledSection]
      : feed;
  const activeChild = children.find((child) => child.key === activeThreadKey);
  const activeChildHasRow =
    activeChild !== undefined &&
    (subagents.get(activeChild.ancestorKey) ?? []).some((child) => child.key === activeChild.key);
  const openRowKey = activeChild?.ancestorKey ?? activeThreadKey;
  const openFinishedChild =
    activeChild !== undefined && showSubagents && !activeChildHasRow ? activeChild : null;
  // What each section draws: a long group its first rows, with what runs or is open always there.
  const drawnSections = sections.map((section) => {
    const open = isTimelineSectionOpen(section, folds);
    if (section.kind === "settled") return { section, open, rows: settledShelf.rows };
    if (section.density !== "mixed") return { section, open, rows: section.items };
    const limit =
      section.kind !== "project"
        ? (groupPages.get(section.id) ?? GROUP_ROWS)
        : folds[timelineProjectExpandKey(section.groupKey)] === true
          ? Number.POSITIVE_INFINITY
          : PROJECT_ROWS;
    const rows = firstTimelineRows(
      section.items,
      limit,
      (item) => item.attention === "running" || item.key === openRowKey,
    );
    return { section, open, rows };
  });
  const navigationOrder = matterNavigationOrder(
    drawnSections.flatMap(({ open, rows }) => timelineSectionRows(rows, open, openRowKey)),
    (row) => [
      ...timelineSubagentRows(subagents.get(row.key) ?? [], {
        expanded: expandedSubagents.has(row.key),
        activeThreadKey,
      }).rows,
      ...(openFinishedChild?.ancestorKey === row.key ? [openFinishedChild] : []),
    ],
  );
  useMatterThreadAdvance(model, navigationOrder, activeChild?.ancestorKey ?? null);
  const jumpLabels = useMatterThreadShortcuts(
    model,
    navigationOrder,
    activeChild?.ancestorKey ?? null,
  );
  const rowContext: TimelineRowContext = {
    subagents,
    subagentCounts,
    needsChildParents,
    hiddenActiveParent:
      activeChild !== undefined && !showSubagents ? activeChild.ancestorKey : null,
    openFinishedChild,
    openRowKey,
    expandedSubagents,
    toggleSubagents: (parentKey) =>
      setExpandedSubagents((current) => {
        const next = new Set(current);
        if (!next.delete(parentKey)) next.add(parentKey);
        return next;
      }),
    sort,
    projectScoped: projectFilter !== null,
    showRowMenuButton: !hasNativeContextMenu() || isMobile,
    revealActiveRow,
    projectByKey: new Map(projects.map((project) => [project.key, project])),
    jumpLabels,
  };
  const needsRows = needsYouRows(items, needsChildParents);
  const needsByProject = new Map<string, number>();
  for (const item of needsRows) {
    if (item.projectKey === null) continue;
    needsByProject.set(item.projectKey, (needsByProject.get(item.projectKey) ?? 0) + 1);
  }
  const needsElsewhere =
    projectFilter === null
      ? 0
      : needsRows.filter((item) => item.projectKey !== projectFilter).length;
  const scopeName =
    projectFilter === null
      ? gt`All activity`
      : (projects.find((project) => project.key === projectFilter)?.name ?? gt`All activity`);
  const activeProjectKey =
    items.find((item) => item.key === activeThreadKey)?.projectKey ??
    activeChild?.projectKey ??
    null;
  const drawnProjects = sections.flatMap((section) =>
    section.kind === "project" ? [section.id] : [],
  );
  const chooseProjectSort = (next: typeof projectSort) => {
    // By hand starts from the order on screen, so choosing it moves nothing.
    if (next === "manual" && projectOrder.length === 0) setProjectOrder(drawnProjects);
    setProjectSort(next);
  };
  const moveProject = (moved: string, target: string, edge: "before" | "after") =>
    setProjectOrder(moveInOrder(projectOrder, drawnProjects, moved, target, edge));
  const projectDrag = useMatterReorderDrag(PROJECT_DRAG_TYPE, moveProject);
  const [projectMoved, setProjectMoved] = useState("");
  const groupHeader = (section: MatterTimelineSection): TimelineGroupHeader | null => {
    if (section.kind === "machine") {
      const machine = environments.find((entry) => entry.environmentId === section.groupKey);
      return {
        name: machine?.label ?? null,
        icon: (
          <EnvironmentMachineIcon
            aria-hidden
            kind={
              (machine === undefined ? undefined : machines.get(machine.environmentId)) ?? "server"
            }
            className="mlf-group-icon"
          />
        ),
        needs: needsRows.some((item) => item.ref.environmentId === section.groupKey),
      };
    }
    if (section.kind !== "project") return null;
    const key = section.groupKey;
    const project = key === null ? undefined : rowContext.projectByKey.get(key);
    const byHand = projectSort === "manual" && drawnProjects.length > 1;
    const name = project?.name ?? section.items[0]?.projectName ?? null;
    // Folders of one name on two machines are two projects, so their headers say which.
    const machine =
      name !== null && projects.some((other) => other.key !== key && other.name === name)
        ? environments.find((entry) => entry.environmentId === project?.group.environmentId)?.label
        : undefined;
    return {
      name: machine === undefined ? name : `${name} · ${machine}`,
      icon:
        project === undefined ? (
          <LayersIcon aria-hidden className="mlf-group-icon" />
        ) : (
          <ProjectFavicon project={project.group} className="mlf-group-icon" />
        ),
      needs: needsRows.some((item) => item.projectKey === key),
      onNewThread: () => (key === null ? actions.newScratchThread() : actions.newThread(key)),
      ...(key === null
        ? {}
        : {
            onMenu: (event: ReactMouseEvent) => {
              event.preventDefault();
              actions.openProjectMenu(key, menuAnchorOf(event));
            },
          }),
      ...(byHand
        ? {
            drag: projectDrag(section.id, true),
            onMove: (step: -1 | 1) => {
              const place = drawnProjects.indexOf(section.id) + step;
              const target = drawnProjects[place];
              if (target === undefined) return;
              moveProject(section.id, target, step === 1 ? "after" : "before");
              setProjectMoved(
                gt`${{ project: name ?? gt`No project` }} moved to position ${{ position: place + 1 }} of ${{ total: drawnProjects.length }}`,
              );
            },
          }
        : {}),
    };
  };
  const groupFooter = ({ section, rows }: (typeof drawnSections)[number]): ReactNode => {
    if (section.density !== "mixed") return null;
    const hidden = section.items.length - rows.length;
    const project = section.kind === "project";
    const expandKey = timelineProjectExpandKey(section.groupKey);
    const expanded = project && folds[expandKey] === true && section.items.length > PROJECT_ROWS;
    if (hidden === 0 && !expanded) return null;
    const next = Math.min(hidden, GROUP_ROWS);
    return (
      <li>
        <button
          type="button"
          className="mlf-show-more"
          aria-expanded={project ? expanded : undefined}
          onClick={() =>
            project
              ? setFolds((current) => ({ ...current, [expandKey]: !expanded }))
              : setGroupPages((current) =>
                  new Map(current).set(
                    section.id,
                    (current.get(section.id) ?? GROUP_ROWS) + GROUP_ROWS,
                  ),
                )
          }
        >
          <ChevronDownGlyph aria-hidden />
          <span>
            {expanded
              ? gt`Show fewer`
              : project
                ? gt`${{ count: hidden }} more`
                : gt`${plural(
                    { count: next },
                    {
                      one: part`Show ${{ count: next }} more`,
                      other: part`Show ${{ count: next }} more`,
                    },
                  )}`}
          </span>
        </button>
      </li>
    );
  };
  const quiet = useMatterQuietSidebar();
  const [startedQuiet] = useState(quiet);
  const nothingYet = quiet && sections.length === 0 && filter === "all" && !filteredEnvironments;
  const newThreadHint = shortcutLabelForCommand(keybindings, "chat.new");
  const searchHint = shortcutLabelForCommand(keybindings, "commandPalette.toggle");
  const onSettings = pathname.startsWith("/settings") && pathname !== "/settings/scheduled-tasks";

  return (
    <div
      className="mfs mts mlf"
      data-matter-sidebar="timeline"
      data-matter-subagent-step-align={subagentStepAlign}
    >
      <div className="mts-brand">
        <MatterBrandMenu
          onNavigate={closeMobile}
          caret={<ChevronDownGlyph className="mfs-caret" />}
        />
        <MatterTip label={searchHint ? `${gt`Search`}  ${searchHint}` : gt`Search`}>
          <button
            type="button"
            className="mts-ib"
            aria-label={gt`Search`}
            onClick={() => openCommandPalette()}
          >
            <SearchGlyph data-matter-morph-id="search" />
          </button>
        </MatterTip>
        <MatterTip label={needsYouCount > 0 ? gt`Needs you` : gt`Nothing needs you`}>
          <button
            type="button"
            className="mts-ib"
            aria-label={
              needsYouCount > 0 ? gt`Needs you, ${{ count: needsYouCount }} waiting` : gt`Needs you`
            }
            aria-pressed={pathname === "/needs-you"}
            onClick={() => go(() => void navigate({ to: "/needs-you" }))}
          >
            <InboxGlyph data-matter-morph-id="needs" />
            {needsYouCount > 0 ? (
              <span className="mts-badge" aria-hidden>
                {needsYouCount > 99 ? "99+" : needsYouCount}
              </span>
            ) : null}
          </button>
        </MatterTip>
      </div>

      <nav
        className="mts-nav"
        aria-label={gt`Sidebar navigation`}
        data-arriving={startedQuiet && !quiet ? "" : undefined}
      >
        <button
          type="button"
          className="mts-ni"
          data-primary=""
          onClick={() => actions.newThread(projectFilter ?? activeProjectKey)}
        >
          <ComposeGlyph data-matter-morph-id="new-thread" />
          <span>{gt`New thread`}</span>
          {newThreadHint ? <kbd className="mts-kbd">{newThreadHint}</kbd> : null}
        </button>
        {quiet ? (
          <button
            type="button"
            className="mts-ni"
            onClick={() => go(() => openCommandPalette({ open: "add-project" }))}
          >
            <FolderPlusGlyph data-matter-morph-id="add-project" />
            <span>{gt`Add project`}</span>
          </button>
        ) : (
          <button
            type="button"
            className="mts-ni"
            aria-current={pathname === "/tasks" ? "page" : undefined}
            onClick={() => go(() => void navigate({ to: "/tasks" }))}
          >
            <ChecklistGlyph data-matter-morph-id="tasks" />
            <span>{gt`Tasks`}</span>
          </button>
        )}
        <MatterDesignNavItem
          className="mts-ni"
          pathname={pathname}
          go={go}
          icon={<DesignGlyph data-matter-morph-id="design" />}
        />
        {!quiet && issuesSupported && !hiddenEntries.includes("issues") ? (
          <button
            type="button"
            className="mts-ni"
            aria-current={pathname === "/issues" ? "page" : undefined}
            onClick={() =>
              go(() => void navigate({ to: "/issues", search: readIssueListPreferences() }))
            }
          >
            <BoardGlyph data-matter-morph-id="issues" />
            <span>{gt({ context: "sidebar link to the list of issues" })`Issues`}</span>
          </button>
        ) : null}
        {!quiet && pullRequestsSupported && !hiddenEntries.includes("pullRequests") ? (
          <button
            type="button"
            className="mts-ni"
            aria-current={pathname === "/pull-requests" ? "page" : undefined}
            onClick={() =>
              go(
                () =>
                  void navigate({
                    to: "/pull-requests",
                    search: readPullRequestListPreferences(),
                  }),
              )
            }
          >
            <PullRequestOpenGlyph data-matter-morph-id="pull-requests" />
            <span>{gt`Pull requests`}</span>
          </button>
        ) : null}
        {quiet ? null : (
          <button
            type="button"
            className="mts-ni"
            aria-current={pathname === "/settings/scheduled-tasks" ? "page" : undefined}
            onClick={() => go(() => void navigate({ to: "/settings/scheduled-tasks" }))}
          >
            <ClockGlyph data-matter-morph-id="automations" />
            <span>{gt`Automations`}</span>
          </button>
        )}
      </nav>

      <div className="mts-act" hidden={nothingYet}>
        <ProjectScopeMenu
          scopeName={scopeName}
          projectFilter={projectFilter}
          projects={projects}
          needsByProject={needsByProject}
          onSelectProject={setProjectFilter}
          onAddProject={() => go(() => openCommandPalette({ open: "add-project" }))}
          onOpenSettings={() =>
            go(() =>
              projectFilter === null
                ? void navigate({ to: "/settings/projects" })
                : void navigate({
                    to: "/projects/$projectKey",
                    params: { projectKey: projectFilter },
                  }),
            )
          }
        />
        {filter === "needs" ? (
          <button
            type="button"
            className="mts-pill"
            aria-label={gt`Clear Needs you filter`}
            onClick={() => setFilter("all")}
          >
            <span>{gt`Needs you`}</span>
            <CloseGlyph />
          </button>
        ) : null}
        <MenuPrimitive.Root>
          <MatterTip label={gt`View options`}>
            <MenuPrimitive.Trigger
              className="mts-so"
              aria-label={
                sort === "created"
                  ? gt`View options: sorted by created`
                  : sort === "name"
                    ? gt`View options: sorted by name`
                    : gt`View options`
              }
              data-sort={sort}
            >
              <SortGlyph />
              {sort !== "updated" ? (
                <span className="mts-so-lab">{viewLabels.sort[sort]}</span>
              ) : null}
            </MenuPrimitive.Trigger>
          </MatterTip>
          <MatterMenuPopup align="end">
            <MatterTimelineViewChoices
              grouping={savedGrouping}
              onGrouping={setGrouping}
              sort={sort}
              onSort={setSort}
              projectSort={projectSort}
              onProjectSort={chooseProjectSort}
            />
            <MenuPrimitive.Separator className="mk-menu-sep" />
            <MenuPrimitive.Group>
              <MenuPrimitive.GroupLabel className="mk-menu-label">
                {gt({ context: "heading over what the thread list includes" })`Show`}
              </MenuPrimitive.GroupLabel>
              <MenuPrimitive.CheckboxItem
                className="mk-menu-item"
                checked={filter === "needs"}
                onCheckedChange={(checked: boolean) => setFilter(checked ? "needs" : "all")}
              >
                <span className="inline-flex size-3.5 items-center justify-center">
                  <MenuPrimitive.CheckboxItemIndicator>
                    <CheckIcon aria-hidden className="mk-menu-check" />
                  </MenuPrimitive.CheckboxItemIndicator>
                </span>
                <span className="mk-menu-text">{gt`Show waiting threads`}</span>
              </MenuPrimitive.CheckboxItem>
              <MenuPrimitive.CheckboxItem
                className="mk-menu-item"
                checked={showSubagents}
                onCheckedChange={(checked: boolean) => setShowSubagents(checked)}
              >
                <span className="inline-flex size-3.5 items-center justify-center">
                  <MenuPrimitive.CheckboxItemIndicator>
                    <CheckIcon aria-hidden className="mk-menu-check" />
                  </MenuPrimitive.CheckboxItemIndicator>
                </span>
                <span className="mk-menu-text">{gt`Active subagents`}</span>
              </MenuPrimitive.CheckboxItem>
            </MenuPrimitive.Group>
          </MatterMenuPopup>
        </MenuPrimitive.Root>
        {environments.length > 1 || filteredEnvironments ? (
          <Popover>
            <MatterTip label={gt`Filter environments`}>
              <PopoverTrigger
                render={<button type="button" className="mts-ib" />}
                aria-label={gt`Filter environments`}
                aria-pressed={filteredEnvironments}
              >
                <ServerIcon aria-hidden />
              </PopoverTrigger>
            </MatterTip>
            <PopoverPopup
              align="end"
              padding="none"
              width="sm"
              aria-label={gt`Filter environments`}
            >
              <SidebarEnvironmentFilter
                selectedCount={selectedCount}
                environments={environments}
                excludedEnvironmentIds={excludedEnvironmentIds}
                machineByEnvironmentId={machines}
                primaryEnvironmentId={primaryId}
                onChange={changeEnvironmentFilter}
              />
            </PopoverPopup>
          </Popover>
        ) : null}
      </div>

      {grouping === "project" && projectSort === "manual" ? (
        <span role="status" className="sr-only">
          {projectMoved}
        </span>
      ) : null}
      <div ref={observeScrollFade} className="mts-list" onKeyDown={moveRowFocus}>
        {projectFilter === null ? <NeedsYouSidebarRow /> : null}
        <MatterCrew crew={crew} needsOnly={filter === "needs"} nowMs={nowMs} />
        {needsElsewhere > 0 ? (
          <button
            type="button"
            className="mlf-elsewhere"
            aria-label={gt`Needs you in other projects: ${{ count: needsElsewhere }}. Show all activity`}
            onClick={() => setProjectFilter(null)}
          >
            <span className="mts-need" aria-hidden />
            <span>{gt`Needs you in other projects`}</span>
            <span className="mlf-count">{needsElsewhere}</span>
            <ChevronGlyph className="mts-cr" aria-hidden />
          </button>
        ) : null}
        {drawnSections.map((drawn) => {
          const { section, open, rows } = drawn;
          const settled = section.kind === "settled";
          const scopeKey = `${projectFilter ?? ""}:${filter}:${sort}:${grouping}`;
          return (
            <TimelineSection
              key={`${section.id}:${scopeKey}`}
              model={model}
              section={rows === section.items ? section : { ...section, items: rows }}
              all={settled ? rows : section.items}
              open={open}
              onToggle={() => setFolds((current) => ({ ...current, [section.foldKey]: !open }))}
              context={rowContext}
              group={groupHeader(section)}
              footer={groupFooter(drawn)}
              {...(settled
                ? {
                    count: settledShelf.total,
                    footer:
                      settledShelf.hiddenCount > 0 ? (
                        <li>
                          <button
                            type="button"
                            className="mlf-show-more"
                            aria-disabled={settledShelf.loading}
                            onClick={settledShelf.showMore}
                          >
                            <ChevronDownGlyph aria-hidden />
                            <span>
                              {settledShelf.loading
                                ? gt`Loading`
                                : settledShelf.failed
                                  ? gt`Could not load older threads. Retry`
                                  : gt`${plural(
                                      { count: settledShelf.nextCount },
                                      {
                                        one: part`Show ${{ count: settledShelf.nextCount }} more`,
                                        other: part`Show ${{ count: settledShelf.nextCount }} more`,
                                      },
                                    )}`}
                            </span>
                          </button>
                        </li>
                      ) : null,
                  }
                : {})}
            />
          );
        })}
        {!nothingYet && sections.length === 0 && (filter !== "needs" || crew.needsCount === 0) ? (
          <div className="mlf-empty">
            <p className="mfs-empty">
              {filter === "needs" ? (
                projectFilter === null ? (
                  gt`Nothing needs you right now.`
                ) : (
                  gt`Nothing in ${{ project: scopeName }} needs you.`
                )
              ) : filteredEnvironments && projectFilter === null ? (
                <T>No threads in the selected environments</T>
              ) : projectFilter === null ? (
                gt`No threads yet.`
              ) : (
                gt`No threads in ${{ project: scopeName }} yet.`
              )}
            </p>
            {filteredEnvironments ? (
              <button
                type="button"
                className="mlf-empty-action"
                onClick={() => changeEnvironmentFilter(new Set())}
              >
                <ServerIcon aria-hidden />
                <span>
                  <T>Show all environments</T>
                </span>
              </button>
            ) : null}
            {filter === "all" && !filteredEnvironments ? (
              <button
                type="button"
                className="mlf-empty-action"
                onClick={() => actions.newThread(projectFilter ?? activeProjectKey)}
              >
                <ComposeGlyph />
                <span>
                  {projectFilter === null
                    ? gt`New thread`
                    : gt`New thread in ${{ project: scopeName }}`}
                </span>
              </button>
            ) : null}
            {projectFilter !== null ? (
              <button
                type="button"
                className="mlf-empty-action"
                onClick={() => setProjectFilter(null)}
              >
                <LayersIcon aria-hidden />
                <span>{gt`Show all activity`}</span>
              </button>
            ) : null}
          </div>
        ) : null}
        <MatterAsideFoot needsOnly={filter === "needs"} nowMs={nowMs} />
      </div>

      <div className="mfs-notices">
        <SidebarProviderUpdatePill />
        <MatterWorktreeSpaceNotice />
        <SidebarUpdateArchitectureWarning />
        <SidebarThreadUndoNotice />
      </div>
      {!hiddenEntries.includes("usage") ? (
        <TimelineMeters
          meters={meters}
          providers={primaryId === null ? [] : (providers.get(primaryId) ?? [])}
          nowMs={nowMs}
          onOpen={() => go(() => void navigate({ to: "/usage" }))}
        />
      ) : null}
      <footer className="mts-foot" data-matter-footer>
        <button
          type="button"
          className="mts-set"
          aria-current={onSettings ? "page" : undefined}
          onClick={() =>
            go(() => (onSettings ? void navigateToMainApp() : void navigate({ to: "/settings" })))
          }
        >
          <GearGlyph data-matter-morph-id="settings" />
          <span>{gt`Settings`}</span>
        </button>
        <ul className="mlf-foot-update">
          <MatterUpdateNotice />
          <SidebarHostPressureWarning />
        </ul>
        <MatterTip label={gt`Keyboard shortcuts`} side="top">
          <button
            type="button"
            className="mts-help"
            aria-label={gt`Keyboard shortcuts`}
            onClick={() => go(() => void navigate({ to: "/settings/keybindings" }))}
          >
            <HelpGlyph />
          </button>
        </MatterTip>
      </footer>
    </div>
  );
}
