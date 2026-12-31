// oxlint-disable effecttsgo/global-date -- Timeline sections follow the device's local calendar days, outside an Effect runtime.
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { MatterDecision } from "@t3tools/contracts/matterDecisions";
import {
  isMatterBotTopicThreadId,
  matterBotMainThreadId,
} from "@t3tools/contracts/matterNativeBots";
import { matterBotFamilyBotId } from "@t3tools/contracts/orchestrationV2";
import type { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ProviderInteractionMode } from "@t3tools/contracts/providerPolicy";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";

import { toServerClock } from "../clock.ts";
import { scopedThreadKey, scopeThreadRef } from "../environment/index.ts";
import type { EnvironmentThreadShell } from "../state/models.ts";
import { effectiveSnoozed } from "../state/threadSettled.ts";
import { sortPinnedThreadsByOrderKey } from "../state/threadSort.ts";
import {
  resolveThreadListRowStatus,
  resolveThreadRequest,
  type ThreadListRowStatusInput,
} from "../state/threadStatus.ts";
import { resolveThreadCurrentPullRequestLink } from "../threadPullRequests.ts";

/** Where a thread sits in the attention order, most urgent first. */
export type MatterThreadAttention = "needs" | "running" | "review" | "idle";
/** "blocked": the last run ended on something the agent was not allowed to do. */
export type MatterNeedsKind = "approval" | "input" | "request" | "limited" | "blocked";
export const MATTER_TIMELINE_SORTS = ["updated", "created", "name"] as const;
export type MatterTimelineSort = (typeof MATTER_TIMELINE_SORTS)[number];
/** What the sections between Pinned and Snoozed stand for. */
export const MATTER_TIMELINE_GROUPINGS = [
  "activity",
  "project",
  "status",
  "machine",
  "none",
] as const;
export type MatterTimelineGrouping = (typeof MATTER_TIMELINE_GROUPINGS)[number];
export const MATTER_PROJECT_SORTS = ["recent", "name", "manual"] as const;
export type MatterProjectSort = (typeof MATTER_PROJECT_SORTS)[number];
export type MatterListFilter = "all" | "needs";

export type MatterPullRequestState = "open" | "merged" | "closed" | "draft";

export interface MatterPullRequestBadge {
  readonly number: number;
  readonly state: MatterPullRequestState;
}

export interface MatterProjectRef {
  readonly key: string;
  readonly name: string;
}

export interface MatterThreadItem {
  readonly key: string;
  readonly ref: ScopedThreadRef;
  readonly title: string;
  readonly projectKey: string | null;
  readonly projectName: string | null;
  readonly attention: MatterThreadAttention;
  /**
   * What it waits on. "blocked" is the exception: there is nothing to answer, so it comes with
   * `attention: "review"` and behaves as a failed run does, gone once the chat is opened.
   */
  readonly needsKind: MatterNeedsKind | null;
  readonly failed: boolean;
  readonly unread: boolean;
  readonly suppressUnreadAttention?: boolean;
  readonly pinned: boolean;
  /** Upstream's pinned order, which a drag in the Pinned section rewrites. */
  readonly pinOrderKey?: string | null;
  readonly settled: boolean;
  /** When it settled, for the Settled section's order. */
  readonly settledAt?: string | null;
  readonly snoozed: boolean;
  /** Last meaningful change, for ordering and relative ages. */
  readonly activityAt: string;
  /** When the current run started, while one is running. */
  readonly runningSince: string | null;
  /** Running only because the agent resumes when its background work ends, not mid-turn. */
  readonly waitsOnBackground: boolean;
  readonly providerName: string | null;
  /** The provider driving the thread now, for its brand mark; null when unknown. */
  readonly driver: ProviderDriverKind | null;
  /** The thread's current pull request, for the inline PR badge. */
  readonly pullRequest: MatterPullRequestBadge | null;
  /** The thread this one runs under (a subagent or delegated task), as a scoped key. */
  readonly parentKey: string | null;
  readonly createdAt: string;
  readonly branch: string | null;
  /** Set when the thread runs in its own worktree rather than the project's checkout. */
  readonly worktreePath: string | null;
  /** True while the thread's workspace or run is still preparing (e.g. creating a worktree). */
  readonly preparing?: boolean;
  /** True while creating or setting up a new worktree before the agent starts. */
  readonly preparingWorktree?: boolean;
  /** True while this row is a local placeholder before the server's thread shell arrives. */
  readonly launching?: boolean;
  /** Goal threads carry a small target glyph. */
  readonly interactionMode?: ProviderInteractionMode;
  /** The Matter Bot whose conversation this is; its Crew row lists it, never the Timeline. */
  readonly botId?: string | null;
  /** An Orchestrate thread, which rows mark with a glyph. */
  readonly orchestrator?: boolean;
  /** Asks its lead marked waiting on the user: decisions that file it under Needs you. */
  readonly decisions?: number;
  /** It waits on the user or runs, but on a machine out of reach: the row says so in its place. */
  readonly machineAway?: boolean;
  /** A Claude Cloud session shown as a chat; its `ref` is synthetic and names no thread. */
  readonly cloud?: MatterCloudChatRef | null;
}

/** An Orchestrate thread's ask counts, as `/api/mattr/orchestrator/threads` reports them. */
export interface MatterOrchestratorRowSummary {
  readonly openAsks: number;
  readonly waitingOnUser: number;
}

/**
 * Whether an Orchestrate thread needs the user: any ask its lead marked waiting on them, even
 * while the lead or its children keep working. Open asks alone are the lead's to handle.
 */
function matterOrchestratorNeedsUser(summary: MatterOrchestratorRowSummary): boolean {
  return summary.waitingOnUser > 0;
}

/** Marks Orchestrate threads and their pending decisions, keyed by scoped thread key. */
export function withOrchestratorAsks<T extends MatterThreadItem>(
  items: ReadonlyArray<T>,
  summaries: ReadonlyMap<string, MatterOrchestratorRowSummary>,
): ReadonlyArray<T> {
  if (summaries.size === 0) return items;
  return items.map((item) => {
    const summary = summaries.get(item.key);
    if (summary === undefined) return item;
    return {
      ...item,
      orchestrator: true,
      decisions: matterOrchestratorNeedsUser(summary) ? summary.waitingOnUser : 0,
    };
  });
}

/**
 * On a machine out of reach what waits on the user can't be answered, and nobody can say that a
 * run goes on, so such a chat neither raises a hand nor works until the machine is back. A failure
 * still raises one: it only wants reading. Goes last, after every step that sets `attention`.
 */
export function withMachinesAway<T extends MatterThreadItem>(
  items: ReadonlyArray<T>,
  away: ReadonlySet<EnvironmentId>,
): ReadonlyArray<T> {
  if (away.size === 0) return items;
  return items.map((item) => {
    if (!away.has(item.ref.environmentId)) return item;
    const live = item.attention === "needs" || item.attention === "running";
    if (!live && (item.decisions ?? 0) === 0) return item;
    return {
      ...item,
      attention: live ? (item.unread ? "review" : "idle") : item.attention,
      needsKind: stoppedBlocked(item) ? item.needsKind : null,
      runningSince: null,
      waitsOnBackground: false,
      decisions: 0,
      machineAway: true,
    };
  });
}

/** What a cloud chat row needs to open and act on its session. */
export interface MatterCloudChatRef {
  readonly sessionId: string;
  /** The Claude instance whose sign-in reads and writes the session. */
  readonly instanceId: ProviderInstanceId;
  readonly url: string;
  readonly state: "running" | "idle" | "needs_input" | "failed" | "archived";
}

/**
 * A row status as each client's thread list resolves it (web's sidebar status, mobile's list
 * status). Both fold an opened failure back to "ready"; mobile reports "preparing" as "working".
 * Mobile's connection states say nothing about the run, so they file like "ready".
 */
export type MatterRowStatusInput =
  | "connecting"
  | "reconnecting"
  | "offline"
  | "approval"
  | "action"
  | "blocked"
  | "input"
  | "request"
  | "limited"
  | "preparing"
  | "working"
  | "waiting"
  | "failed"
  | "ready";

/**
 * A client's row status, with the run that ended on a blocked action told apart: upstream says
 * "action" for it too, though nothing in that chat waits for an answer.
 */
export function matterRowStatus(thread: ThreadListRowStatusInput): MatterRowStatusInput {
  const status = resolveThreadListRowStatus(thread);
  return status === "action" && resolveThreadRequest(thread) === null ? "blocked" : status;
}

/** Whether its last run ended on something the agent was not allowed to do. */
export function stoppedBlocked(item: Pick<MatterThreadItem, "needsKind">): boolean {
  return item.needsKind === "blocked";
}

/**
 * The client-neutral part of a sidebar item. Each client passes its own row status and unread
 * rule, so the Timeline reads a thread the same way that client's other lists do.
 */
export function buildMatterThreadItem(
  thread: EnvironmentThreadShell,
  project: MatterProjectRef | null,
  nowIso: string,
  options: {
    readonly status: MatterRowStatusInput;
    readonly unread: boolean;
    readonly driver?: ProviderDriverKind | null;
    readonly preparingWorktree?: boolean;
    readonly launching?: boolean;
  },
): MatterThreadItem {
  const ref = scopeThreadRef(thread.environmentId, thread.id);
  const { status, unread } = options;
  const heldByBackground = backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks);
  let attention: MatterThreadAttention;
  let needsKind: MatterNeedsKind | null = null;
  switch (status) {
    case "approval":
    case "input":
    case "request":
    case "limited":
      attention = "needs";
      needsKind = status;
      break;
    case "action":
      attention = "needs";
      needsKind = "input";
      break;
    case "preparing":
    case "working":
      attention = "running";
      break;
    case "waiting":
      // Blocked on a child thread is still this turn, and so is work the agent resumes from;
      // a dev server or monitor left running only holds when the agent marked it awaited.
      attention =
        thread.runtime?.status === "running" || heldByBackground
          ? "running"
          : unread
            ? "review"
            : "idle";
      break;
    case "blocked":
      attention = "review";
      needsKind = "blocked";
      break;
    case "failed":
      attention = "review";
      break;
    default:
      attention = heldByBackground ? "running" : unread ? "review" : "idle";
  }
  const waitsOnBackground =
    heldByBackground &&
    attention === "running" &&
    status !== "preparing" &&
    status !== "working" &&
    thread.runtime?.status !== "running";
  return {
    key: scopedThreadKey(ref),
    ref,
    title: thread.title,
    projectKey: project?.key ?? null,
    projectName: project?.name ?? null,
    attention,
    needsKind,
    failed: status === "failed",
    unread,
    pinned: thread.pinnedAt != null,
    pinOrderKey: thread.pinOrderKey,
    settled: thread.settledOverride === "settled",
    settledAt: thread.settledAt,
    snoozed: effectiveSnoozed(thread, { now: nowIso }),
    activityAt: latestTimestamp([
      thread.latestRun?.completedAt ?? null,
      thread.latestUserMessageAt,
      thread.createdAt,
    ]),
    runningSince:
      attention === "running"
        ? (thread.runtime?.activityStartedAt ?? thread.latestRun?.startedAt ?? null)
        : null,
    waitsOnBackground,
    providerName: thread.runtime?.providerName ?? null,
    driver: options.driver ?? null,
    pullRequest: resolvePullRequestBadge(thread),
    parentKey: resolveParentKey(thread),
    createdAt: thread.createdAt,
    branch: thread.branch ?? null,
    worktreePath: thread.worktreePath ?? null,
    ...(status === "preparing" ? { preparing: true } : {}),
    ...(options.preparingWorktree !== undefined
      ? options.preparingWorktree
        ? { preparingWorktree: true }
        : {}
      : status === "preparing" && thread.latestRun?.waitingForAccount !== true
        ? { preparingWorktree: true }
        : {}),
    ...(options.launching === true ? { launching: true } : {}),
    interactionMode: thread.interactionMode,
    botId: matterBotFamilyBotId(thread),
  };
}

function resolvePullRequestBadge(thread: EnvironmentThreadShell): MatterPullRequestBadge | null {
  const link = resolveThreadCurrentPullRequestLink(thread.pullRequests ?? []);
  if (link === null) return null;
  const snapshot = link.snapshot;
  const state: MatterPullRequestState =
    snapshot === null
      ? "open"
      : snapshot.state === "open"
        ? snapshot.isDraft
          ? "draft"
          : "open"
        : snapshot.state;
  return { number: link.number, state };
}

/** A delegated task names its parent across environments; a subagent names one in its own. */
function resolveParentKey(thread: EnvironmentThreadShell): string | null {
  if (thread.delegatedFrom != null) {
    return scopedThreadKey(
      scopeThreadRef(thread.delegatedFrom.environmentId, thread.delegatedFrom.threadId),
    );
  }
  const { parentThreadId, relationshipToParent } = thread.lineage;
  if (relationshipToParent !== "subagent" || parentThreadId === null) return null;
  return scopedThreadKey(scopeThreadRef(thread.environmentId, parentThreadId));
}

function latestTimestamp(values: ReadonlyArray<string | null>): string {
  let best: string | null = null;
  let bestMs = Number.NEGATIVE_INFINITY;
  for (const value of values) {
    if (value === null) continue;
    const ms = Date.parse(value);
    if (!Number.isNaN(ms) && ms > bestMs) {
      best = value;
      bestMs = ms;
    }
  }
  return best ?? new Date(0).toISOString();
}

/**
 * Provider-native subagent threads still working. They have no run of their own, so their shells
 * stay idle (fresh or resumed); the parent's pending background work names them by child thread.
 */
export function workingNativeSubagentKeys(
  threads: ReadonlyArray<Pick<EnvironmentThreadShell, "environmentId" | "pendingBackgroundTasks">>,
): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const thread of threads) {
    for (const task of thread.pendingBackgroundTasks) {
      if (task.kind !== "subagent" || task.childThreadId == null) continue;
      keys.add(scopedThreadKey(scopeThreadRef(thread.environmentId, task.childThreadId)));
    }
  }
  return keys;
}

/** Shows those subagent threads as running, since their latest message (the launch or resume). */
export function withNativeSubagentWork<T extends MatterThreadItem>(
  items: ReadonlyArray<T>,
  workingKeys: ReadonlySet<string>,
): ReadonlyArray<T> {
  if (workingKeys.size === 0) return items;
  return items.map((item) =>
    !workingKeys.has(item.key) || item.attention === "needs" || item.attention === "running"
      ? item
      : { ...item, attention: "running", runningSince: item.activityAt },
  );
}

/**
 * Threads with a subagent or delegated task still running anywhere below them, keyed to when
 * the earliest of those runs started. Walks `parentKey` up from each running thread, so a
 * grandchild counts for every ancestor; a lineage cycle stops at the first repeat.
 */
export function workingDescendantSince(
  lineage: ReadonlyArray<MatterThreadItem>,
): ReadonlyMap<string, string> {
  const parentOf = new Map(lineage.map((item) => [item.key, item.parentKey]));
  const since = new Map<string, string>();
  for (const item of lineage) {
    if (item.attention !== "running") continue;
    const started = item.runningSince ?? item.activityAt;
    const visited = new Set<string>([item.key]);
    let ancestor = item.parentKey;
    while (ancestor !== null && !visited.has(ancestor)) {
      visited.add(ancestor);
      const current = since.get(ancestor);
      if (current === undefined || Date.parse(started) < Date.parse(current)) {
        since.set(ancestor, started);
      }
      ancestor = parentOf.get(ancestor) ?? null;
    }
  }
  return since;
}

/**
 * Shows a thread as running while any of its descendants runs, even after its own turn ended.
 * A thread that needs you keeps that state; the rest return to their own once the work ends.
 */
export function withDescendantWork<T extends MatterThreadItem>(
  items: ReadonlyArray<T>,
  workingSince: ReadonlyMap<string, string>,
): ReadonlyArray<T> {
  return items.map((item) => {
    const since = workingSince.get(item.key);
    if (since === undefined || item.attention === "needs" || item.attention === "running") {
      return item;
    }
    return { ...item, attention: "running", runningSince: since };
  });
}

/** "12m", "3h", "2d", "1w", "4mo", "1y": the age column's compact form. */
export function compactAge(iso: string | null, nowMs: number): string {
  if (iso === null) return "";
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return "";
  const minutes = Math.max(1, Math.floor((nowMs - at) / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  if (days < 30) return `${Math.floor(days / 7)}w`;
  if (days < 365) return `${Math.floor(days / 30)}mo`;
  return `${Math.floor(days / 365)}y`;
}

export type MatterTimelineSectionKind =
  | "needs"
  | "pinned"
  | "working"
  | "today"
  | "yesterday"
  | "week"
  | "days30"
  | "month"
  | "unread"
  | "review"
  | "rest"
  | "project"
  | "machine"
  | "all"
  | "snoozed"
  | "settled";

export interface MatterTimelineSection<T extends MatterThreadItem = MatterThreadItem> {
  /** Stable across renders: the kind, "YYYY-MM", or the project or machine it stands for. */
  readonly id: string;
  /** Where its fold is saved. Each grouping keeps its own folds. */
  readonly foldKey: string;
  readonly kind: MatterTimelineSectionKind;
  /** The project or machine a section stands for; null for chats outside any project. */
  readonly groupKey: string | null;
  /** Local midnight on the 1st, for a month section's label. */
  readonly monthStartMs: number | null;
  readonly items: ReadonlyArray<T>;
  /**
   * Two-line rows while the context still matters, one line once a thread is history. A "mixed"
   * section spans both, so `timelineRowDensity` settles each row.
   */
  readonly density: "full" | "compact" | "mixed";
  readonly foldable: boolean;
  readonly openByDefault: boolean;
}

const FIXED_ORDER = [
  "needs",
  "pinned",
  "working",
  "today",
  "yesterday",
  "week",
  "days30",
  "unread",
  "review",
  "rest",
  "all",
] as const satisfies ReadonlyArray<MatterTimelineSectionKind>;

/** After the months: threads put away, which come back by themselves or from their row menu. */
const TAIL_ORDER = [
  "snoozed",
  "settled",
] as const satisfies ReadonlyArray<MatterTimelineSectionKind>;

const SECTION_SHAPE: Record<
  MatterTimelineSectionKind,
  Pick<MatterTimelineSection, "density" | "foldable" | "openByDefault">
> = {
  needs: { density: "full", foldable: false, openByDefault: true },
  pinned: { density: "full", foldable: true, openByDefault: true },
  working: { density: "full", foldable: true, openByDefault: true },
  today: { density: "full", foldable: true, openByDefault: true },
  yesterday: { density: "full", foldable: true, openByDefault: true },
  week: { density: "compact", foldable: true, openByDefault: true },
  days30: { density: "compact", foldable: true, openByDefault: false },
  month: { density: "compact", foldable: true, openByDefault: false },
  unread: { density: "full", foldable: true, openByDefault: true },
  review: { density: "mixed", foldable: true, openByDefault: true },
  rest: { density: "mixed", foldable: true, openByDefault: true },
  project: { density: "mixed", foldable: true, openByDefault: true },
  machine: { density: "mixed", foldable: true, openByDefault: true },
  all: { density: "mixed", foldable: true, openByDefault: true },
  snoozed: { density: "compact", foldable: true, openByDefault: false },
  settled: { density: "compact", foldable: true, openByDefault: false },
};

/** `null` for a timestamp that doesn't parse, which files under Today rather than January 1970. */
function timelineAt(item: MatterThreadItem, sort: MatterTimelineSort): number | null {
  const at = Date.parse(sort === "created" ? item.createdAt : item.activityAt);
  return Number.isFinite(at) ? at : null;
}

const NAMES = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** By title, or newest first by the list's sort; a timestamp that doesn't parse sorts last. */
function timelineOrder(sort: MatterTimelineSort) {
  return (left: MatterThreadItem, right: MatterThreadItem) =>
    (sort === "name" ? NAMES.compare(left.title, right.title) : 0) ||
    (timelineAt(right, sort) ?? 0) - (timelineAt(left, sort) ?? 0);
}

/** How long a working row has run: the column it shows, so the section sorts by it too. */
function runningAt(item: MatterThreadItem): number {
  const at = Date.parse(item.runningSince ?? item.activityAt);
  return Number.isFinite(at) ? at : 0;
}

/**
 * Whether a thread waits on the user: its own request, a subagent's, an Orchestrate lead's
 * decision, or a failed or blocked run nobody has looked at yet. Opening such a thread reads it,
 * which drops it back to its day.
 */
export function timelineRaisesHand(
  item: MatterThreadItem,
  needsChildParents: ReadonlySet<string>,
): boolean {
  if (item.attention === "needs" || needsChildParents.has(item.key)) return true;
  if ((item.decisions ?? 0) > 0) return true;
  return (
    (item.failed || stoppedBlocked(item)) &&
    item.unread &&
    !item.suppressUnreadAttention &&
    !item.settled &&
    !item.snoozed
  );
}

function startOfLocalDay(nowMs: number, daysBack = 0): number {
  const date = new Date(nowMs);
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - daysBack);
  return date.getTime();
}

function startOfLocalMonth(ms: number): number {
  const date = new Date(ms);
  date.setHours(0, 0, 0, 0);
  date.setDate(1);
  return date.getTime();
}

function monthId(monthStartMs: number): string {
  const date = new Date(monthStartMs);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function settledAtMs(item: MatterThreadItem): number {
  const at = Date.parse(item.settledAt ?? item.activityAt);
  return Number.isFinite(at) ? at : 0;
}

/** Pinned threads in upstream's pin order (the one a drag sets), newest pins first when unkeyed. */
function sortMatterPinned<T extends MatterThreadItem>(items: ReadonlyArray<T>): T[] {
  return sortPinnedThreadsByOrderKey(
    items.map((item) => ({
      id: item.ref.threadId,
      environmentId: item.ref.environmentId,
      createdAt: item.createdAt,
      pinOrderKey: item.pinOrderKey ?? null,
      item,
    })),
  ).map((entry) => entry.item);
}

/**
 * Every pinned thread the feed lists, in Pinned's order. One that waits on you is filed under Needs
 * you in the feed but is still a pin here.
 */
export function matterPinnedThreads<T extends MatterThreadItem>(items: ReadonlyArray<T>): T[] {
  return sortMatterPinned(
    items.filter((item) => item.pinned && item.botId == null && !item.settled && !item.snoozed),
  );
}

export interface MatterTimelineOptions {
  readonly nowMs: number;
  readonly sort: MatterTimelineSort;
  readonly projectFilter: string | null;
  readonly filter: MatterListFilter;
  readonly needsChildParents?: ReadonlySet<string>;
  readonly grouping?: MatterTimelineGrouping;
  readonly projectSort?: MatterProjectSort;
  /** The order the user gave their projects, as section ids. */
  readonly projectOrder?: ReadonlyArray<string>;
  /** Section ids of pinned projects, which lead unless the order is the user's own. */
  readonly pinnedProjects?: ReadonlySet<string>;
  /** Machines in the order their sections take. */
  readonly machineOrder?: ReadonlyArray<string>;
  /** Files waiting chats in their project, for a client whose own row above the list counts them. */
  readonly needsInProjects?: boolean;
}

/** A project's section, and its fold; null files chats outside any project. */
export function timelineProjectSectionId(projectKey: string | null): string {
  return `project:${projectKey ?? "none"}`;
}

/** The fold that says whether a project lists every chat or only its first few. */
export function timelineProjectExpandKey(projectKey: string | null): string {
  return `project-all:${projectKey ?? "none"}`;
}

/**
 * The grouping a list can show: one project's chats have no projects to tell apart, nor one
 * machine's any machines, so those read by activity. The saved choice stays.
 */
export function effectiveTimelineGrouping(
  grouping: MatterTimelineGrouping,
  scope: { readonly projectScoped: boolean; readonly machineCount: number },
): MatterTimelineGrouping {
  if (grouping === "project" && scope.projectScoped) return "activity";
  if (grouping === "machine" && scope.machineCount < 2) return "activity";
  return grouping;
}

/** Where a grouping saves the fold of a section the groupings share. */
export function timelineFoldKey(grouping: MatterTimelineGrouping, id: string): string {
  return grouping === "activity" ? id : `${grouping}/${id}`;
}

/**
 * Whether a grouped row still needs its second line: history has dropped to one, and so has a row
 * whose project is named above it when nothing else would stand there.
 */
export function timelineRowDensity(
  section: Pick<MatterTimelineSection, "density" | "kind">,
  item: MatterThreadItem,
  options: { readonly nowMs: number; readonly sort: MatterTimelineSort },
): "full" | "compact" {
  if (section.density !== "mixed") return section.density;
  if (
    section.kind === "project" &&
    item.attention !== "running" &&
    !item.failed &&
    !stoppedBlocked(item) &&
    item.branch === null &&
    item.worktreePath === null &&
    item.pullRequest === null
  ) {
    return "compact";
  }
  // A list by name keeps one row height, so nothing in it moves as chats age.
  if (options.sort === "name" || item.unread || item.attention !== "idle") return "full";
  const at = timelineAt(item, options.sort);
  return at === null || at >= startOfLocalDay(options.nowMs, 1) ? "full" : "compact";
}

/** A long group's first rows, plus any further down that `keep` names. */
export function firstTimelineRows<T extends MatterThreadItem>(
  items: ReadonlyArray<T>,
  limit: number,
  keep: (item: T) => boolean,
): ReadonlyArray<T> {
  if (items.length <= limit) return items;
  const kept = new Set(items.filter(keep));
  for (const item of items) {
    if (kept.size >= limit) break;
    kept.add(item);
  }
  return items.filter((item) => kept.has(item));
}

/** An order after one id moves beside another. Ids not drawn now keep their place. */
export function moveInOrder(
  saved: ReadonlyArray<string>,
  drawn: ReadonlyArray<string>,
  moved: string,
  target: string,
  edge: "before" | "after",
): ReadonlyArray<string> {
  if (moved === target) return saved;
  const order = [...saved, ...drawn.filter((id) => !saved.includes(id))].filter(
    (id) => id !== moved,
  );
  const at = order.indexOf(target);
  if (at === -1) return saved;
  order.splice(edge === "after" ? at + 1 : at, 0, moved);
  return order;
}

/** Project sections as `projectSort` has them; `recent` arrives most pressing first. */
function orderProjects(
  recent: ReadonlyArray<string>,
  names: ReadonlyMap<string, string | null>,
  options: MatterTimelineOptions,
): ReadonlyArray<string> {
  const sort = options.projectSort ?? "recent";
  const pins = sort === "manual" ? undefined : options.pinnedProjects;
  const pinnedFirst = (left: string, right: string) =>
    Number(pins?.has(right) ?? false) - Number(pins?.has(left) ?? false);
  // Copied, not `toSorted`: Hermes has none.
  if (sort === "recent") return [...recent].sort(pinnedFirst);
  const saved = sort === "manual" ? (options.projectOrder ?? []) : [];
  const place = new Map(saved.map((id, index) => [id, index]));
  return [...recent].sort((left, right) => {
    const byPin = pinnedFirst(left, right);
    if (byPin !== 0) return byPin;
    const byPlace = (place.get(left) ?? saved.length) - (place.get(right) ?? saved.length);
    if (byPlace !== 0) return byPlace;
    const leftName = names.get(left) ?? null;
    const rightName = names.get(right) ?? null;
    if (leftName === null || rightName === null) {
      return Number(leftName === null) - Number(rightName === null);
    }
    return NAMES.compare(leftName, rightName) || (left < right ? -1 : 1);
  });
}

/**
 * The feed in reading order: waiting on you, pinned, then the chosen grouping (by activity:
 * working, then by day, week and month), with snoozed and settled threads last so nothing put
 * away vanishes. Empty sections are left out, and so are bots' conversations: their Crew row
 * carries their state.
 */
export function buildTimelineSections<T extends MatterThreadItem>(
  items: ReadonlyArray<T>,
  options: MatterTimelineOptions,
): ReadonlyArray<MatterTimelineSection<T>> {
  const needsChildParents = options.needsChildParents ?? new Set<string>();
  const grouping = options.grouping ?? "activity";
  const todayStart = startOfLocalDay(options.nowMs);
  const yesterdayStart = startOfLocalDay(options.nowMs, 1);
  const weekStart = startOfLocalDay(options.nowMs, 7);
  const days30Start = startOfLocalDay(options.nowMs, 30);
  const fixed = new Map<MatterTimelineSectionKind, T[]>();
  const months = new Map<number, T[]>();
  const groups = new Map<string, T[]>();
  const push = <K>(buckets: Map<K, T[]>, key: K, item: T) => {
    const bucket = buckets.get(key);
    if (bucket === undefined) buckets.set(key, [item]);
    else bucket.push(item);
  };
  const fileByDay = (item: T) => {
    const at = timelineAt(item, options.sort);
    if (at === null || at >= todayStart) push(fixed, "today", item);
    else if (at >= yesterdayStart) push(fixed, "yesterday", item);
    else if (at >= weekStart) push(fixed, "week", item);
    else if (at >= days30Start) push(fixed, "days30", item);
    else push(months, startOfLocalMonth(at), item);
  };
  const file = (item: T) => {
    if (grouping === "project") push(groups, timelineProjectSectionId(item.projectKey), item);
    else if (grouping === "machine") push(groups, item.ref.environmentId, item);
    else if (grouping === "none") push(fixed, "all", item);
    else if (item.attention === "running") push(fixed, "working", item);
    else if (grouping === "activity") fileByDay(item);
    else if (item.unread) push(fixed, "unread", item);
    else if (item.pullRequest?.state === "open") push(fixed, "review", item);
    else push(fixed, "rest", item);
  };
  const needsInGroups = grouping === "project" && options.needsInProjects === true;
  const raised = new Set<T>();
  for (const item of items) {
    if (item.botId != null) continue;
    const raisesHand = timelineRaisesHand(item, needsChildParents);
    if (options.projectFilter !== null && item.projectKey !== options.projectFilter) continue;
    if (options.filter === "needs" && !raisesHand) continue;
    if (raisesHand) raised.add(item);
    if (raisesHand && !needsInGroups) push(fixed, "needs", item);
    else if (raisesHand) file(item);
    else if (item.settled) push(fixed, "settled", item);
    else if (item.snoozed) push(fixed, "snoozed", item);
    else if (item.pinned) push(fixed, "pinned", item);
    else file(item);
  }
  const inOrder = timelineOrder(options.sort);
  const latestStartFirst = (left: T, right: T) => runningAt(right) - runningAt(left);
  const workingOrder = options.sort === "name" ? inOrder : latestStartFirst;
  const pressing = (item: T) => (raised.has(item) ? 2 : item.attention === "running" ? 1 : 0);
  // What waits or works leads its group, so a long one never buries it. By name, rows hold still.
  const groupOrder = (sort: MatterTimelineSort) => {
    const order = timelineOrder(sort);
    return (left: T, right: T) =>
      (sort === "name" ? 0 : pressing(right) - pressing(left)) ||
      (sort !== "name" && pressing(left) === 1
        ? latestStartFirst(left, right)
        : order(left, right));
  };
  const sections: MatterTimelineSection<T>[] = [];
  const add = (
    kind: MatterTimelineSectionKind,
    rows: ReadonlyArray<T>,
    extra: Partial<MatterTimelineSection<T>> = {},
  ) => {
    const id = extra.id ?? kind;
    sections.push({
      id,
      foldKey: timelineFoldKey(grouping, id),
      kind,
      groupKey: null,
      monthStartMs: null,
      items: rows,
      ...SECTION_SHAPE[kind],
      ...extra,
    });
  };
  for (const kind of FIXED_ORDER) {
    const bucket = fixed.get(kind);
    if (bucket === undefined) continue;
    add(
      kind,
      kind === "pinned"
        ? sortMatterPinned(bucket)
        : [...bucket].sort(kind === "working" ? workingOrder : inOrder),
    );
  }
  for (const monthStartMs of [...months.keys()].sort((left, right) => right - left)) {
    add("month", [...(months.get(monthStartMs) ?? [])].sort(inOrder), {
      id: monthId(monthStartMs),
      monthStartMs,
    });
  }
  if (grouping === "project") {
    // Chats waiting above still count for their project's place, or it would sink as one asks.
    const recent = [...[...groups.values()].flat(), ...raised].sort(groupOrder("updated"));
    const names = new Map(
      recent.map((item) => [timelineProjectSectionId(item.projectKey), item.projectName] as const),
    );
    for (const id of orderProjects([...names.keys()], names, options)) {
      const bucket = groups.get(id);
      if (bucket === undefined) continue;
      add("project", [...bucket].sort(groupOrder(options.sort)), {
        id,
        foldKey: id,
        groupKey: bucket[0]?.projectKey ?? null,
      });
    }
  } else if (grouping === "machine") {
    const machineOrder = options.machineOrder ?? [];
    const place = (id: string) => {
      const at = machineOrder.indexOf(id);
      return at === -1 ? machineOrder.length : at;
    };
    for (const environmentId of [...groups.keys()].sort(
      (left, right) => place(left) - place(right) || (left < right ? -1 : 1),
    )) {
      const id = `machine:${environmentId}`;
      add("machine", [...(groups.get(environmentId) ?? [])].sort(groupOrder(options.sort)), {
        id,
        foldKey: id,
        groupKey: environmentId,
      });
    }
  }
  for (const kind of TAIL_ORDER) {
    const bucket = fixed.get(kind);
    if (bucket === undefined) continue;
    add(
      kind,
      [...bucket].sort(
        kind === "settled" ? (left, right) => settledAtMs(right) - settledAtMs(left) : inOrder,
      ),
    );
  }
  return sections;
}

/**
 * What attention cycling visits, in order: the Needs you section as the Timeline shows it, then
 * finished chats nobody has opened yet, newest first. Settled and snoozed chats are left out.
 * Bots' conversations stay queued, though no section lists them; each client opens them as the bot.
 */
export function matterAttentionQueue(
  items: ReadonlyArray<MatterThreadItem>,
  options: { readonly needsChildParents: ReadonlySet<string>; readonly sort: MatterTimelineSort },
): ReadonlyArray<string> {
  const needs: MatterThreadItem[] = [];
  const unseen: MatterThreadItem[] = [];
  for (const item of items) {
    if (timelineRaisesHand(item, options.needsChildParents)) needs.push(item);
    else if (
      item.attention === "review" &&
      item.unread &&
      !item.suppressUnreadAttention &&
      !item.settled &&
      !item.snoozed
    ) {
      unseen.push(item);
    }
  }
  const inOrder = timelineOrder(options.sort);
  return [...needs.sort(inOrder), ...unseen.sort(inOrder)].map((item) => item.key);
}

export interface MatterBotChat {
  readonly botId: string;
  /** The topic it opens as, or null for the bot's Main. */
  readonly topic: string | null;
  readonly ref: ScopedThreadRef;
  readonly key: string;
}

/**
 * Where a bot's conversation opens on the bot's page: a topic as itself, Main and room deliveries
 * on Main. A subagent opens as the topic it works under when `items` can walk up to it.
 * Null for ordinary threads.
 */
export function matterBotChat(
  item: MatterThreadItem,
  items?: ReadonlyMap<string, MatterThreadItem>,
): MatterBotChat | null {
  if (item.botId == null) return null;
  let top = item;
  const visited = new Set([item.key]);
  for (
    let parent = top.parentKey === null ? undefined : items?.get(top.parentKey);
    parent !== undefined && !visited.has(parent.key);
    parent = top.parentKey === null ? undefined : items?.get(top.parentKey)
  ) {
    visited.add(parent.key);
    top = parent;
  }
  const topic = isMatterBotTopicThreadId(top.ref.threadId) ? top.ref.threadId : null;
  const ref = scopeThreadRef(item.ref.environmentId, topic ?? matterBotMainThreadId(item.botId));
  return { botId: item.botId, topic, ref, key: scopedThreadKey(ref) };
}

export interface MatterAttentionChat {
  /** The chat that opens: the thread itself, or the bot chat its conversation opens in. */
  readonly key: string;
  readonly ref: ScopedThreadRef;
  /** The first queued thread that put the chat in the queue. */
  readonly item: MatterThreadItem;
  readonly botId: string | null;
}

/**
 * The attention queue as the chats it opens: a bot's conversations under the bot chat its page
 * opens (Main, or each topic), once each, at the place of the first of them.
 */
export function matterAttentionChats(
  items: ReadonlyMap<string, MatterThreadItem>,
  options: { readonly needsChildParents: ReadonlySet<string>; readonly sort: MatterTimelineSort },
): ReadonlyArray<MatterAttentionChat> {
  const chats = new Map<string, MatterAttentionChat>();
  for (const key of matterAttentionQueue([...items.values()], options)) {
    const item = items.get(key);
    if (item === undefined) continue;
    const bot = matterBotChat(item, items);
    const chatKey = bot?.key ?? key;
    if (!chats.has(chatKey)) {
      chats.set(chatKey, {
        key: chatKey,
        ref: bot?.ref ?? item.ref,
        item,
        botId: bot?.botId ?? null,
      });
    }
  }
  return [...chats.values()];
}

/** The chat after the open one, wrapping; the first when the open one isn't queued. */
export function nextAttentionKey(
  queue: ReadonlyArray<string>,
  activeKey: string | null,
): string | null {
  if (queue.length === 0) return null;
  const index = activeKey === null ? -1 : queue.indexOf(activeKey);
  return queue[(index + 1) % queue.length] ?? null;
}

/** The Settled section before any of its rows are local, when they all wait on a page read. */
export function emptyTimelineSettledSection<T extends MatterThreadItem = MatterThreadItem>(
  grouping: MatterTimelineGrouping = "activity",
): MatterTimelineSection<T> {
  return {
    id: "settled",
    foldKey: timelineFoldKey(grouping, "settled"),
    kind: "settled",
    groupKey: null,
    monthStartMs: null,
    items: [],
    ...SECTION_SHAPE.settled,
  };
}

/**
 * Whether a section shows its rows: the choice saved for this grouping, else the one made under
 * Activity for a section both have, else the section's own default.
 */
export function isTimelineSectionOpen(
  section: Pick<MatterTimelineSection, "id" | "foldable" | "openByDefault"> & {
    readonly foldKey?: string;
  },
  folds: Readonly<Record<string, boolean>>,
): boolean {
  if (!section.foldable) return true;
  return folds[section.foldKey ?? section.id] ?? folds[section.id] ?? section.openByDefault;
}

export type MatterTimelineNeedsKind = MatterNeedsKind | "subagent" | "decision";

export type MatterTimelineRowState =
  | {
      readonly tone: "needs";
      readonly kind: MatterTimelineNeedsKind;
      readonly age: string;
      /** How many decisions wait, for kind "decision". */
      readonly count?: number;
    }
  | { readonly tone: "running"; readonly elapsed: string }
  | { readonly tone: "background"; readonly elapsed: string }
  | { readonly tone: "failed"; readonly age: string }
  | { readonly tone: "idle"; readonly age: string };

/** What a row says at its right edge: what it waits on, how long it has run, or how old it is. */
export function timelineRowState(
  item: MatterThreadItem,
  options: {
    readonly childNeedsYou: boolean;
    readonly sort: MatterTimelineSort;
    readonly nowMs: number;
  },
): MatterTimelineRowState {
  // The machine stamped these times, so its own clock ages them.
  const nowMs = toServerClock(item.ref.environmentId, options.nowMs);
  // How long a request has waited, from the thread's last activity.
  const waited = compactAge(item.activityAt, nowMs);
  if (item.attention === "needs") {
    return { tone: "needs", kind: item.needsKind ?? "request", age: waited };
  }
  if (options.childNeedsYou) return { tone: "needs", kind: "subagent", age: waited };
  // A real request, an unread failure or a block keeps its own word; decisions come after them.
  const decisions = item.decisions ?? 0;
  if (decisions > 0 && !((item.failed || stoppedBlocked(item)) && item.unread)) {
    return { tone: "needs", kind: "decision", age: waited, count: decisions };
  }
  if (item.attention === "running") {
    return {
      tone: item.waitsOnBackground ? "background" : "running",
      elapsed: compactAge(item.runningSince ?? item.activityAt, nowMs),
    };
  }
  if (stoppedBlocked(item)) return { tone: "needs", kind: "blocked", age: waited };
  if (item.failed) return { tone: "failed", age: compactAge(item.activityAt, nowMs) };
  return {
    tone: "idle",
    age: compactAge(options.sort === "created" ? item.createdAt : item.activityAt, nowMs),
  };
}

export interface MatterTimelineSubagentRows<T> {
  readonly shown: ReadonlyArray<T>;
  /** Running subagents behind the "more" row. */
  readonly hiddenCount: number;
}

/**
 * Which of a thread's subagents get a row. Those waiting on you and the open one always do; the
 * rest fill up to `limit` rows, and the remainder waits behind one "more" row unless that would
 * hide a single subagent. `active` arrives waiting-first, then longest running.
 */
export function visibleTimelineSubagents<T extends Pick<MatterThreadItem, "key" | "attention">>(
  active: ReadonlyArray<T>,
  options: {
    readonly expanded: boolean;
    readonly activeThreadKey: string | null;
    readonly limit?: number;
  },
): MatterTimelineSubagentRows<T> {
  const limit = options.limit ?? 3;
  if (options.expanded || active.length <= limit + 1) return { shown: active, hiddenCount: 0 };
  const forced = active.filter(
    (child) => child.attention === "needs" || child.key === options.activeThreadKey,
  ).length;
  let optional = Math.max(0, limit - forced);
  const shown = active.filter((child) => {
    if (child.attention === "needs" || child.key === options.activeThreadKey) return true;
    if (optional === 0) return false;
    optional -= 1;
    return true;
  });
  const hiddenCount = active.length - shown.length;
  return hiddenCount <= 1 ? { shown: active, hiddenCount: 0 } : { shown, hiddenCount };
}

const WORKTREE_PREFIX = /^(?:t3|t3code)\//i;

/**
 * The branch without the worktree prefix or a leading `<project>/`, which would only repeat the
 * project icon that leads the row.
 */
export function shortTimelineBranchLabel(branch: string, projectName: string | null): string {
  const trimmed = branch.trim();
  const withoutWorktree = trimmed.replace(WORKTREE_PREFIX, "");
  if (projectName === null) return withoutWorktree || trimmed;
  const slug = projectName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (slug !== "" && withoutWorktree.toLowerCase().startsWith(`${slug}/`)) {
    return withoutWorktree.slice(slug.length + 1) || trimmed;
  }
  return withoutWorktree || trimmed;
}

/** What tells a chat from another of the same title in the same list. */
export type MatterThreadTell =
  | { readonly kind: "name"; readonly name: string }
  | { readonly kind: "started"; readonly at: string };

/**
 * For each title several items share, what only that item has: its project, else its machine, else
 * its provider, else when it started. A title nobody shares needs none.
 */
export function tellThreadsApart(
  items: ReadonlyArray<MatterThreadItem>,
  machineName: (environmentId: string) => string | null,
): ReadonlyMap<string, MatterThreadTell> {
  // Hermes has no Map.groupBy.
  const byTitle = new Map<string, MatterThreadItem[]>();
  for (const item of items) {
    const title = item.title.trim().toLowerCase();
    const same = byTitle.get(title);
    if (same) same.push(item);
    else byTitle.set(title, [item]);
  }
  const tells = new Map<string, MatterThreadTell>();
  const reads: ReadonlyArray<(item: MatterThreadItem) => string | null> = [
    (item) => item.projectName,
    (item) => machineName(item.ref.environmentId),
    (item) => item.providerName,
  ];
  for (const same of byTitle.values()) {
    if (same.length < 2) continue;
    for (const item of same) {
      const name = reads
        .map((read) => ({ own: read(item), read }))
        .find(
          ({ own, read }) =>
            own !== null && same.every((other) => other === item || read(other) !== own),
        )?.own;
      tells.set(item.key, name ? { kind: "name", name } : { kind: "started", at: item.createdAt });
    }
  }
  return tells;
}

/** Overlay per-source state before counting, so a second question never adds another conversation. */
export function withInboxDecisions<T extends MatterThreadItem>(
  items: readonly T[],
  decisions: ReadonlyMap<string, readonly MatterDecision[]>,
): readonly T[] {
  if (!decisions.size) return items;
  return items.map((item) => {
    const rows = decisions.get(item.key);
    if (!rows?.length || item.botId) return item;
    const active = rows.filter(
      (d) =>
        d.urgency === "blocking" &&
        d.source.kind !== "merge_settle" &&
        !d.snoozedUntil &&
        !d.dismissed &&
        !d.pendingDispatch,
    );
    const waiting = rows.some((d) =>
      ["user_input", "approval", "link_request", "secret_request", "proposed_plan"].includes(
        d.source.kind,
      ),
    );
    const quiet = waiting && !active.length;
    return {
      ...item,
      decisions:
        active.length +
        (rows.some((d) => d.source.kind === "orchestrate_wait") ? 0 : (item.decisions ?? 0)),
      ...(quiet && item.attention === "needs"
        ? { attention: "idle" as const, needsKind: null }
        : {}),
      ...(!active.length &&
      rows.some(
        (d) =>
          d.source.kind === "failed_run" ||
          (!item.failed &&
            !stoppedBlocked(item) &&
            item.attention === "review" &&
            (d.source.kind === "prose_decision" || d.source.kind === "merge_settle")),
      )
        ? { suppressUnreadAttention: true }
        : {}),
    };
  });
}
