import {
  buildTimelineSections,
  firstTimelineRows,
  isTimelineSectionOpen,
  timelineProjectExpandKey,
  timelineProjectSectionId,
  type MatterProjectSort,
  type MatterThreadItem,
  type MatterTimelineSection,
} from "@t3tools/client-runtime/matter/timeline-feed";

import {
  chatEntryFor,
  parentsWaitingOnChildren,
  type ChatsListEntry,
} from "../chats/chatsTimeline";
import {
  chatPreview,
  chatRowTime,
  shellRunningSubagentCount,
  type ChatPreview,
  type ChatPreviewShell,
  type ChatRowTime,
  type LatestReply,
} from "./chatPreview";
import type { DrawerGrouping } from "./sidebarView";

type ChatEntry = Extract<ChatsListEntry, { type: "chat" }>;

export type DrawerChatEntry = ChatEntry & {
  readonly pinned: boolean;
  /** Under its project's header, which names the project, so the row doesn't. */
  readonly grouped: boolean;
  /** A subagent or delegated task still working or waiting on you, under its chat. */
  readonly nested: boolean;
  /** Line two: the latest reply, or what the chat waits on or is doing; or none. */
  readonly preview: ChatPreview;
  /** When the chat last moved, as the trailing edge dates it. */
  readonly time: ChatRowTime | null;
  /** Live working or waiting subagents under this chat (reconciled across shell and child threads). */
  readonly workingSubagents: number;
  /** True on the final visible row inside a project folder so its guide rail terminates cleanly. */
  readonly lastInGroup: boolean;
};

/** The sidebar's sections: the Mac Timeline's, or Pinned and Recents by project. */
export type DrawerSectionKind =
  | "needs"
  | "pinned"
  | "active"
  | "today"
  | "yesterday"
  | "week"
  | "earlier"
  | "unread"
  | "review"
  | "rest"
  | "machine"
  | "recents";

export type DrawerChatsEntry =
  | {
      readonly type: "section";
      readonly key: string;
      /** Where its fold is saved: each grouping keeps its own. */
      readonly fold: string;
      readonly kind: DrawerSectionKind;
      /** The machine a machine section stands for. */
      readonly environmentId: string | null;
      /** Null for a section that never folds. */
      readonly open: boolean | null;
      readonly count: number;
      readonly activeCount: number;
      readonly unreadCount: number;
      readonly first: boolean;
    }
  | {
      readonly type: "project";
      /** Also its fold's key. */
      readonly key: string;
      readonly projectKey: string | null;
      /** Null for chats outside any project. */
      readonly name: string | null;
      readonly open: boolean;
      readonly count: number;
      readonly activeCount: number;
      readonly needsCount: number;
      readonly unreadCount: number;
      readonly workingSubagents: number;
      readonly hasSelected: boolean;
      readonly first: boolean;
    }
  | {
      /** Trailing toggle inside a capped project group ("Show N more" / "Show less"). */
      readonly type: "project-more";
      readonly key: string;
      readonly projectKey: string | null;
      readonly expandKey: string;
      /** Hidden chat count when capped; 0 when expanded so the user can collapse back. */
      readonly hidden: number;
    }
  | DrawerChatEntry;

export const PINNED_FOLD = "pinned";
/** Kept with the folds: whether this device files the sidebar by project instead of activity. */
export const BY_PROJECT_FOLD = "sidebar:by-project";

/** The Timeline's sections the sidebar shows, each under one header; older ones join Earlier. */
const ACTIVITY_KIND: Partial<Record<MatterTimelineSection["kind"], DrawerSectionKind>> = {
  needs: "needs",
  pinned: "pinned",
  working: "active",
  today: "today",
  yesterday: "yesterday",
  week: "week",
  days30: "earlier",
  month: "earlier",
  unread: "unread",
  review: "review",
  rest: "rest",
  machine: "machine",
};

/**
 * Each top-level chat's subagents and delegated tasks, at any depth, that still work or wait on
 * you: those waiting on you first, then the longest running. Finished ones never show, as on the
 * Mac's Timeline.
 */
export function activeChildrenByRoot(
  items: ReadonlyArray<MatterThreadItem>,
): ReadonlyMap<string, ReadonlyArray<MatterThreadItem>> {
  const byKey = new Map(items.map((item) => [item.key, item]));
  const index = new Map<string, MatterThreadItem[]>();
  for (const item of items) {
    if (item.parentKey === null) continue;
    if (item.attention !== "running" && item.attention !== "needs") continue;
    let root = item.parentKey;
    const visited = new Set([item.key]);
    while (!visited.has(root)) {
      visited.add(root);
      const parent = byKey.get(root)?.parentKey ?? null;
      if (parent === null) break;
      root = parent;
    }
    const bucket = index.get(root) ?? [];
    bucket.push(item);
    index.set(root, bucket);
  }
  for (const bucket of index.values()) {
    bucket.sort(
      (left, right) =>
        Number(right.attention === "needs") - Number(left.attention === "needs") ||
        Date.parse(left.runningSince ?? left.activityAt) -
          Date.parse(right.runningSince ?? right.activityAt),
    );
  }
  return index;
}

/**
 * Live working or waiting subagent count per thread key, reconciling active child threads with
 * each shell's `runningSubagentCount` (or pending background subagents) without double-counting.
 */
export function workingSubagentCounts(
  items: ReadonlyArray<MatterThreadItem>,
  shells?: ReadonlyMap<string, ChatPreviewShell>,
): ReadonlyMap<string, number> {
  const childrenByParent = new Map<string, MatterThreadItem[]>();
  for (const item of items) {
    if (item.parentKey === null) continue;
    const bucket = childrenByParent.get(item.parentKey);
    if (bucket) bucket.push(item);
    else childrenByParent.set(item.parentKey, [item]);
  }
  const counts = new Map<string, number>();
  const visiting = new Set<string>();
  const countFor = (key: string): number => {
    const cached = counts.get(key);
    if (cached !== undefined) return cached;
    if (visiting.has(key)) return 0;
    visiting.add(key);
    const children = childrenByParent.get(key) ?? [];
    let directActive = 0;
    let descendants = 0;
    for (const child of children) {
      if (child.attention === "running" || child.attention === "needs") directActive += 1;
      descendants += countFor(child.key);
    }
    const own = Math.max(directActive, shellRunningSubagentCount(shells?.get(key)));
    const total = own + descendants;
    visiting.delete(key);
    counts.set(key, total);
    return total;
  };
  for (const item of items) countFor(item.key);
  return counts;
}

/** The fold key of a project's section; each project folds on its own. */
export const projectFold = timelineProjectSectionId;

/** The fold key tracking whether a dense project's capped chat list is expanded. */
export const projectExpandFold = timelineProjectExpandKey;

/**
 * By activity, the Mac Timeline's sections (older days join Earlier). By project, Pinned then
 * Recents, each project of two or more chats under its own header, a lone chat a plain row unless projectFolders is set.
 * Snoozed and archived chats stay out; they come back by themselves or through Search.
 */
export function buildDrawerChats(input: {
  readonly items: ReadonlyArray<MatterThreadItem>;
  readonly nowMs: number;
  readonly folds: Readonly<Record<string, boolean>>;
  readonly grouping?: DrawerGrouping;
  readonly projectSort?: MatterProjectSort;
  readonly projectOrder?: ReadonlyArray<string>;
  readonly machineOrder?: ReadonlyArray<string>;
  readonly flat?: boolean;
  readonly projectFolders?: boolean;
  readonly projectChatLimit?: number;
  readonly selectedKey?: string | null;
  readonly shells?: ReadonlyMap<string, ChatPreviewShell>;
  readonly replies?: ReadonlyMap<string, LatestReply>;
}): ReadonlyArray<DrawerChatsEntry> {
  const needsChildParents = parentsWaitingOnChildren(input.items);
  const grouping = input.grouping ?? "activity";
  const topLevel = input.items.filter((item) => item.parentKey === null);
  const sectionsBy = (by: DrawerGrouping) =>
    buildTimelineSections(topLevel, {
      nowMs: input.nowMs,
      sort: "updated",
      projectFilter: null,
      filter: "all",
      needsChildParents,
      grouping: by,
      projectSort: input.projectSort,
      projectOrder: input.projectOrder,
      machineOrder: input.machineOrder,
      // The Needs You row over the list counts them, so by project a chat keeps its place.
      needsInProjects: true,
    });
  const sections = sectionsBy(grouping);
  const children = activeChildrenByRoot(input.items);
  const subagentCounts = workingSubagentCounts(input.items, input.shells);
  const entry = (
    item: MatterThreadItem,
    pinned: boolean,
    grouped: boolean,
    nested = false,
    lastInGroup = false,
  ): DrawerChatEntry => {
    const workingSubagents = subagentCounts.get(item.key) ?? 0;
    const chat = chatEntryFor(item, {
      nowMs: input.nowMs,
      childNeedsYou: needsChildParents.has(item.key),
      compact: true,
      last: false,
    });
    const preview = chatPreview({
      state: chat.state,
      item,
      shell: input.shells?.get(item.key),
      reply: input.replies?.get(item.key) ?? null,
      workingSubagents,
    });
    return {
      ...chat,
      pinned,
      grouped,
      nested,
      preview,
      time: nested ? null : chatRowTime(item.activityAt, input.nowMs),
      workingSubagents,
      lastInGroup,
    };
  };
  // A chat's row, then its active subagents under it.
  const rows = (
    item: MatterThreadItem,
    pinned: boolean,
    grouped: boolean,
    isLastChatInGroup = false,
  ): DrawerChatEntry[] => {
    const activeKids = children.get(item.key) ?? [];
    return [
      entry(item, pinned, grouped, false, isLastChatInGroup && activeKids.length === 0),
      ...activeKids.map((child, index) =>
        entry(child, false, grouped, true, isLastChatInGroup && index === activeKids.length - 1),
      ),
    ];
  };
  const sectionStats = (items: ReadonlyArray<MatterThreadItem>) => {
    let activeCount = 0;
    let unreadCount = 0;
    for (const item of items) {
      if (item.attention === "running") activeCount += 1;
      if (item.unread) unreadCount += 1;
    }
    return { count: items.length, activeCount, unreadCount };
  };
  if (grouping !== "project") {
    if (input.flat) {
      return sections.flatMap((section) =>
        ACTIVITY_KIND[section.kind] === undefined
          ? []
          : section.items.flatMap((item) => rows(item, item.pinned, false)),
      );
    }
    const entries: DrawerChatsEntry[] = [];
    const groupedSections: Array<{
      readonly id: string;
      readonly fold: string;
      readonly kind: DrawerSectionKind;
      readonly environmentId: string | null;
      readonly open: boolean | null;
      readonly showing: boolean;
      readonly items: MatterThreadItem[];
    }> = [];
    for (const section of sections) {
      const kind = ACTIVITY_KIND[section.kind];
      if (kind === undefined) continue;
      const previous = groupedSections.at(-1);
      if (previous !== undefined && previous.kind === kind && kind !== "machine") {
        previous.items.push(...section.items);
        continue;
      }
      const id = kind === "earlier" ? "earlier" : kind === "machine" ? section.id : section.kind;
      const fold = kind === "earlier" ? id : section.foldKey;
      const showing = isTimelineSectionOpen({ ...section, id, foldKey: fold }, input.folds);
      groupedSections.push({
        id,
        fold,
        kind,
        environmentId: section.kind === "machine" ? section.groupKey : null,
        open: section.foldable ? showing : null,
        showing,
        items: [...section.items],
      });
    }
    for (const [index, section] of groupedSections.entries()) {
      entries.push({
        type: "section",
        key: section.id,
        fold: section.fold,
        kind: section.kind,
        environmentId: section.environmentId,
        open: section.open,
        ...sectionStats(section.items),
        first: index === 0,
      });
      if (section.showing) {
        entries.push(...section.items.flatMap((item) => rows(item, item.pinned, false)));
      }
    }
    return entries;
  }
  const pinnedSection = sections.find((section) => section.kind === "pinned");
  const projects = sections.filter((section) => section.kind === "project");
  const recents = projects.flatMap((section) => section.items);
  const pinnedOpen =
    pinnedSection !== undefined && isTimelineSectionOpen(pinnedSection, input.folds);
  const pinnedEntries: ReadonlyArray<DrawerChatsEntry> =
    pinnedSection === undefined
      ? []
      : [
          {
            type: "section",
            key: PINNED_FOLD,
            fold: pinnedSection.foldKey,
            kind: "pinned",
            environmentId: null,
            open: pinnedOpen,
            ...sectionStats(pinnedSection.items),
            first: true,
          },
          ...(pinnedOpen ? pinnedSection.items.flatMap((item) => rows(item, true, false)) : []),
        ];
  const shared = projects.some((section) => section.items.length > 1 && section.groupKey !== null);
  const recentsHeader = (first: boolean): DrawerChatsEntry => ({
    type: "section",
    key: "recents",
    fold: "recents",
    kind: "recents",
    environmentId: null,
    open: null,
    ...sectionStats(recents),
    first,
  });
  if (!shared && !input.projectFolders) {
    return [
      ...pinnedEntries,
      ...(recents.length > 0 ? [recentsHeader(pinnedEntries.length === 0)] : []),
      // With no project to head, the chats read by activity.
      ...sectionsBy("activity")
        .filter((section) => section.kind !== "pinned" && ACTIVITY_KIND[section.kind] !== undefined)
        .flatMap((section) => section.items.flatMap((item) => rows(item, false, false))),
    ];
  }
  const leadsAlone = !input.projectFolders && projects[0]!.items.length < 2;
  const entries: DrawerChatsEntry[] = [
    ...pinnedEntries,
    // A lone chat leading Recents would otherwise sit under Pinned with no header of its own.
    ...(leadsAlone ? [recentsHeader(pinnedEntries.length === 0)] : []),
  ];
  for (const { id: fold, items: chats, ...section } of projects) {
    const first = chats[0]!;
    if (!input.projectFolders && chats.length < 2) {
      entries.push(...rows(first, false, false));
      continue;
    }
    let activeCount = 0;
    let needsCount = 0;
    let unreadCount = 0;
    let workingSubagents = 0;
    let hasSelected = false;
    for (const chat of chats) {
      const needs = chat.attention === "needs" || needsChildParents.has(chat.key);
      if (needs) needsCount += 1;
      else if (chat.attention === "running") activeCount += 1;
      if (chat.unread) unreadCount += 1;
      workingSubagents += subagentCounts.get(chat.key) ?? 0;
      if (
        input.selectedKey != null &&
        (chat.key === input.selectedKey ||
          (children.get(chat.key) ?? []).some((child) => child.key === input.selectedKey))
      ) {
        hasSelected = true;
      }
    }
    const isOpen = isTimelineSectionOpen({ ...section, id: fold }, input.folds);
    entries.push({
      type: "project",
      key: fold,
      projectKey: first.projectKey,
      name: first.projectKey === null ? null : first.projectName,
      open: isOpen,
      count: chats.length,
      activeCount,
      needsCount,
      unreadCount,
      workingSubagents,
      hasSelected,
      first: entries.length === 0,
    });
    if (!isOpen) continue;
    const limit = input.projectChatLimit;
    const expandKey = projectExpandFold(first.projectKey);
    const expanded = input.folds[expandKey] === true;
    const visible =
      limit === undefined || expanded
        ? chats
        : firstTimelineRows(
            chats,
            limit,
            (chat) =>
              chat.attention === "needs" ||
              chat.attention === "running" ||
              needsChildParents.has(chat.key) ||
              (children.get(chat.key)?.length ?? 0) > 0 ||
              (subagentCounts.get(chat.key) ?? 0) > 0 ||
              (input.selectedKey != null &&
                (chat.key === input.selectedKey ||
                  (children.get(chat.key) ?? []).some((child) => child.key === input.selectedKey))),
          );
    const hidden = chats.length - visible.length;
    const showToggle = limit !== undefined && chats.length > limit && (hidden > 0 || expanded);
    visible.forEach((chat, index) => {
      const isLast = !showToggle && index === visible.length - 1;
      entries.push(...rows(chat, false, true, isLast));
    });
    if (showToggle) {
      entries.push({
        type: "project-more",
        key: `${fold}:more`,
        projectKey: first.projectKey,
        expandKey,
        hidden,
      });
    }
  }
  return entries;
}
