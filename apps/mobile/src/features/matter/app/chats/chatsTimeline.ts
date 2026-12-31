import {
  buildTimelineSections,
  compactAge,
  isTimelineSectionOpen,
  tellThreadsApart,
  timelineRowState,
  type MatterThreadItem,
  type MatterTimelineRowState,
  type MatterTimelineSection,
} from "@t3tools/client-runtime/matter/timeline-feed";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { quietRunSince } from "@t3tools/client-runtime/state/thread-execution";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import type { ServerConfig } from "@t3tools/contracts/server";

import {
  chatPreview,
  shellRunningSubagentCount,
  type ChatPreview,
  type ChatPreviewShell,
  type LatestReply,
} from "../drawer/chatPreview";

import { chatRowTime, type ChatRowTime } from "./chatRowTime";

export type ChatTell =
  | { readonly kind: "name"; readonly name: string }
  | { readonly kind: "started"; readonly at: string; readonly today: boolean };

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
      /** Line two; with nothing to say it names the project, never a branch. */
      readonly preview: ChatPreview;
      /** Line one's end: how long it has run or been quiet, else its age. */
      readonly time: ChatRowTime | null;
      /** What tells it from another chat of the same title. */
      readonly tell: ChatTell | null;
      /** Its own subagents and delegated tasks still working or waiting on you. */
      readonly workingSubagents: number;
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

/**
 * How many of each chat's own subagents and delegated tasks work or wait on you, as the Mac counts
 * them: a grandchild counts for its own parent. A shell can know of ones not listed yet.
 */
export function workingSubagentCounts(
  items: ReadonlyArray<MatterThreadItem>,
  shells?: ReadonlyMap<string, ChatPreviewShell>,
): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const item of items) {
    if (item.parentKey === null) continue;
    if (item.attention !== "running" && item.attention !== "needs") continue;
    counts.set(item.parentKey, (counts.get(item.parentKey) ?? 0) + 1);
  }
  for (const item of items) {
    const reported = shellRunningSubagentCount(shells?.get(item.key));
    if (reported > (counts.get(item.key) ?? 0)) counts.set(item.key, reported);
  }
  return counts;
}

/** What rows read besides their own thread. Every part is optional; a row says less without it. */
export interface ChatRowSources {
  readonly shells?: ReadonlyMap<string, ChatPreviewShell> | undefined;
  readonly replies?: ReadonlyMap<string, LatestReply> | undefined;
  /** Since when a running chat's agent has sent nothing, for chats quiet long enough to say so. */
  readonly quietSince?: ReadonlyMap<string, string> | undefined;
  readonly machineNames?: ReadonlyMap<string, string> | undefined;
}

/** Since when each running chat's agent has sent nothing, for `ChatRowSources.quietSince`. */
export function quietChats(
  shells: ReadonlyMap<string, EnvironmentThreadShell>,
  configs: ReadonlyMap<EnvironmentId, Pick<ServerConfig, "quietRuns">>,
): Map<string, string> {
  const quietSince = new Map<string, string>();
  for (const [key, thread] of shells) {
    if (thread.runtime?.status !== "running") continue;
    const since = quietRunSince(configs.get(thread.environmentId), thread);
    if (since !== null) quietSince.set(key, since);
  }
  return quietSince;
}

type ChatEntry = Extract<ChatsListEntry, { type: "chat" }>;

/** Makes a list's chat rows, each with what its two lines say. */
export function chatEntries(
  items: ReadonlyArray<MatterThreadItem>,
  nowMs: number,
  sources: ChatRowSources = {},
) {
  const waitingParents = parentsWaitingOnChildren(items);
  const counts = workingSubagentCounts(items, sources.shells);
  const machineName = (id: string) => sources.machineNames?.get(id) ?? null;
  // Archived chats are told apart among themselves, so putting one away quiets the one that stays.
  const listed = items.filter((item) => item.parentKey === null && item.botId == null);
  const tells = new Map([
    ...tellThreadsApart(
      listed.filter((item) => !item.settled),
      machineName,
    ),
    ...tellThreadsApart(
      listed.filter((item) => item.settled),
      machineName,
    ),
  ]);
  const tellFor = (key: string): ChatTell | null => {
    const tell = tells.get(key);
    if (tell?.kind !== "started") return tell ?? null;
    return { ...tell, today: new Date(tell.at).toDateString() === new Date(nowMs).toDateString() };
  };
  const entryFor = (item: MatterThreadItem, compact: boolean): ChatEntry => {
    const state = timelineRowState(item, {
      childNeedsYou: waitingParents.has(item.key),
      sort: "updated",
      nowMs,
    });
    const quietSince = sources.quietSince?.get(item.key);
    const preview = chatPreview({
      state,
      item,
      shell: sources.shells?.get(item.key),
      reply: sources.replies?.get(item.key) ?? null,
      quietFor: quietSince === undefined ? null : compactAge(quietSince, nowMs),
      machine: machineName(item.ref.environmentId),
    });
    return {
      type: "chat",
      key: item.key,
      item,
      state,
      compact,
      preview,
      time:
        preview.kind === "quiet"
          ? { kind: "elapsed", text: preview.since }
          : "elapsed" in state
            ? { kind: "elapsed", text: state.elapsed }
            : chatRowTime(item.activityAt, nowMs),
      tell: tellFor(item.key),
      workingSubagents: counts.get(item.key) ?? 0,
    };
  };
  return { waitingParents, counts, entryFor };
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
  /** "open" opens every section, as a list without headers has no fold to close. */
  readonly folds: Readonly<Record<string, boolean>> | "open";
  /**
   * Archived shows this many rows and counts `total` (the server's older archived chats
   * included), so a "Show more" row pages the rest in.
   */
  readonly archived?: { readonly limit: number; readonly total: number };
  readonly sources?: ChatRowSources;
}): ReadonlyArray<ChatsListEntry> {
  const { waitingParents, entryFor } = chatEntries(input.items, input.nowMs, input.sources);
  const sections = buildTimelineSections(
    input.items.filter((item) => item.parentKey === null),
    {
      nowMs: input.nowMs,
      sort: "updated",
      projectFilter: null,
      filter: "all",
      needsChildParents: waitingParents,
    },
  );
  return sections.flatMap((section): ChatsListEntry[] => {
    const open = input.folds === "open" || isTimelineSectionOpen(section, input.folds);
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
      ...items.map((item) => entryFor(item, section.density === "compact")),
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
