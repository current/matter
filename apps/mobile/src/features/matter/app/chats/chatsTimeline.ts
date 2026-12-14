import {
  buildTimelineSections,
  isTimelineSectionOpen,
  shortTimelineBranchLabel,
  timelineRowState,
  type MatterThreadItem,
  type MatterTimelineRowState,
  type MatterTimelineSection,
} from "@t3tools/client-runtime/matter/timeline-feed";
import type { ScopedProjectRef } from "@t3tools/contracts";

export type ChatsListEntry =
  | {
      readonly type: "section";
      readonly key: string;
      readonly section: MatterTimelineSection;
      readonly open: boolean;
      /** Chats in the section, counting Archived ones not loaded yet. */
      readonly count: number;
      /** A folded section hides an unread chat. */
      readonly hiddenUnread: boolean;
    }
  | {
      /** Archived's last row while it holds more than it shows. */
      readonly type: "more";
      readonly key: string;
      readonly hidden: number;
    }
  | {
      readonly type: "chat";
      readonly key: string;
      readonly item: MatterThreadItem;
      readonly state: MatterTimelineRowState;
      readonly compact: boolean;
      /** Provider · project · branch, as line two says it. */
      readonly detail: string;
      /** The last row of its section draws no separator. */
      readonly last: boolean;
    };

/** Top-level chats whose subagent or delegated task, at any depth, waits on the user. */
export function parentsWaitingOnChildren(items: ReadonlyArray<MatterThreadItem>): Set<string> {
  const byKey = new Map(items.map((item) => [item.key, item]));
  const parents = new Set<string>();
  for (const item of items) {
    if (item.attention !== "needs") continue;
    const visited = new Set([item.key]);
    let parentKey = item.parentKey;
    while (parentKey !== null && !visited.has(parentKey)) {
      visited.add(parentKey);
      parents.add(parentKey);
      parentKey = byKey.get(parentKey)?.parentKey ?? null;
    }
  }
  return parents;
}

/** Provider · project · branch; under its project's header, without the project. */
export function chatRowDetail(item: MatterThreadItem, withProject = true): string {
  const branch = item.branch ? shortTimelineBranchLabel(item.branch, item.projectName) : null;
  return [item.providerName, withProject ? item.projectName : null, branch]
    .filter(Boolean)
    .join(" · ");
}

type ChatEntry = Extract<ChatsListEntry, { type: "chat" }>;

/** One chat row's entry, as the list and search draw it. */
export function chatEntryFor(
  item: MatterThreadItem,
  options: {
    readonly nowMs: number;
    readonly childNeedsYou: boolean;
    readonly compact: boolean;
    readonly last: boolean;
  },
): ChatEntry {
  return {
    type: "chat",
    key: item.key,
    item,
    state: timelineRowState(item, {
      childNeedsYou: options.childNeedsYou,
      sort: "updated",
      nowMs: options.nowMs,
    }),
    compact: options.compact,
    detail: chatRowDetail(item),
    last: options.last,
  };
}

/**
 * Top-level chats whose title, project or branch contains every word of `query`, newest first.
 * A bot's conversations are the bot's, not chats of their own.
 */
export function searchChats(
  items: ReadonlyArray<MatterThreadItem>,
  query: string,
): ReadonlyArray<MatterThreadItem> {
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return items
    .filter((item) => item.parentKey === null && item.botId == null)
    .filter((item) => {
      const haystack = [item.title, item.projectName, item.branch]
        .filter(Boolean)
        .join(" ")
        .toLocaleLowerCase();
      return words.every((word) => haystack.includes(word));
    })
    .sort((left, right) => Date.parse(right.activityAt) - Date.parse(left.activityAt));
}

/**
 * The Chats list in the Timeline's order (Needs you, Pinned, Active, then by day and month,
 * then Snoozed and Archived), flattened with section headers. Subagents and delegated tasks
 * stay under their chat: they only lift it into Active or Needs you.
 */
export function buildChatsList(input: {
  readonly items: ReadonlyArray<MatterThreadItem>;
  readonly nowMs: number;
  readonly folds: Readonly<Record<string, boolean>>;
  /**
   * Archived shows this many rows and counts `total` (the server's older archived chats
   * included), so a "Show more" row pages the rest in.
   */
  readonly archived?: { readonly limit: number; readonly total: number };
}): ReadonlyArray<ChatsListEntry> {
  const needsChildParents = parentsWaitingOnChildren(input.items);
  const sections = buildTimelineSections(
    input.items.filter((item) => item.parentKey === null),
    { nowMs: input.nowMs, sort: "updated", projectFilter: null, filter: "all", needsChildParents },
  );
  return sections.flatMap((section): ChatsListEntry[] => {
    const open = isTimelineSectionOpen(section, input.folds);
    const archived = section.kind === "settled" ? input.archived : undefined;
    const items = archived ? section.items.slice(0, archived.limit) : section.items;
    const count = archived ? Math.max(archived.total, section.items.length) : section.items.length;
    const hidden = count - items.length;
    const header: ChatsListEntry = {
      type: "section",
      key: `section:${section.id}`,
      section,
      open,
      count,
      hiddenUnread: !open && section.items.some((item) => item.unread),
    };
    if (!open) return [header];
    return [
      header,
      ...items.map((item, index) =>
        chatEntryFor(item, {
          nowMs: input.nowMs,
          childNeedsYou: needsChildParents.has(item.key),
          compact: section.density === "compact",
          last: hidden === 0 && index === items.length - 1,
        }),
      ),
      ...(hidden > 0 ? [{ type: "more" as const, key: `more:${section.id}`, hidden }] : []),
    ];
  });
}

/** The list's machine and project filter; null keeps every one. */
export interface ChatsScope {
  readonly environmentId: string | null;
  /** Scoped project keys of the chosen project group (one repository may span machines). */
  readonly projectKeys: ReadonlySet<string> | null;
  readonly projectRefs: ReadonlyArray<ScopedProjectRef> | null;
}

export function inChatsScope(item: MatterThreadItem, scope: ChatsScope): boolean {
  if (scope.environmentId !== null && item.ref.environmentId !== scope.environmentId) return false;
  if (scope.projectKeys === null) return true;
  return item.projectKey !== null && scope.projectKeys.has(item.projectKey);
}
