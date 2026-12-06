import {
  buildTimelineSections,
  type MatterThreadItem,
} from "@t3tools/client-runtime/matter/timeline-feed";

import {
  chatEntryFor,
  parentsWaitingOnChildren,
  type ChatsListEntry,
} from "../chats/chatsTimeline";
import {
  chatPreview,
  chatRowTime,
  type ChatPreview,
  type ChatPreviewShell,
  type ChatRowTime,
  type LatestReply,
} from "./chatPreview";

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
};

export type DrawerChatsEntry =
  | { readonly type: "pinned"; readonly key: "pinned"; readonly open: boolean }
  | { readonly type: "recents"; readonly key: "recents" }
  | {
      readonly type: "project";
      /** Also its fold's key. */
      readonly key: string;
      readonly projectKey: string | null;
      /** Null for chats outside any project. */
      readonly name: string | null;
      readonly open: boolean;
    }
  | DrawerChatEntry;

export const PINNED_FOLD = "pinned";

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

/** The fold key of a project's section; each project folds on its own. */
export function projectFold(projectKey: string | null): string {
  return `project:${projectKey ?? "none"}`;
}

/**
 * The drawer's chats: Pinned (foldable), then Recents in the Timeline's order. Once two chats
 * share a project, each project with two or more is filed under its header, folding on its own as
 * Files does its locations; a project's only chat stays a plain row in its place. Snoozed and
 * archived chats stay out; they come back by themselves or through Search.
 */
export function buildDrawerChats(input: {
  readonly items: ReadonlyArray<MatterThreadItem>;
  readonly nowMs: number;
  readonly folds: Readonly<Record<string, boolean>>;
  readonly shells?: ReadonlyMap<string, ChatPreviewShell>;
  readonly replies?: ReadonlyMap<string, LatestReply>;
}): ReadonlyArray<DrawerChatsEntry> {
  const open = (fold: string) => input.folds[fold] ?? true;
  const needsChildParents = parentsWaitingOnChildren(input.items);
  const sections = buildTimelineSections(
    input.items.filter((item) => item.parentKey === null),
    { nowMs: input.nowMs, sort: "updated", projectFilter: null, filter: "all", needsChildParents },
  );
  const children = activeChildrenByRoot(input.items);
  const entry = (
    item: MatterThreadItem,
    pinned: boolean,
    grouped: boolean,
    nested = false,
  ): DrawerChatEntry => {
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
    });
    return {
      ...chat,
      pinned,
      grouped,
      nested,
      preview,
      time: nested ? null : chatRowTime(item.activityAt, input.nowMs),
    };
  };
  // A chat's row, then its active subagents under it.
  const rows = (item: MatterThreadItem, pinned: boolean, grouped: boolean) => [
    entry(item, pinned, grouped),
    ...(children.get(item.key) ?? []).map((child) => entry(child, false, grouped, true)),
  ];
  const pinned = sections.filter((section) => section.kind === "pinned").flatMap((s) => s.items);
  const recents = sections
    .filter(
      (section) =>
        section.kind !== "pinned" && section.kind !== "snoozed" && section.kind !== "settled",
    )
    .flatMap((section) => section.items);
  const pinnedEntries: ReadonlyArray<DrawerChatsEntry> =
    pinned.length > 0
      ? [
          { type: "pinned", key: "pinned", open: open(PINNED_FOLD) },
          ...(open(PINNED_FOLD) ? pinned.flatMap((item) => rows(item, true, false)) : []),
        ]
      : [];

  const projects = new Map<string, Array<MatterThreadItem>>();
  for (const item of recents) {
    const fold = projectFold(item.projectKey);
    const chats = projects.get(fold);
    if (chats) chats.push(item);
    else projects.set(fold, [item]);
  }
  const shared = [...projects.values()].some(
    (chats) => chats.length > 1 && chats[0]!.projectKey !== null,
  );
  if (!shared) {
    return [
      ...pinnedEntries,
      { type: "recents", key: "recents" },
      ...recents.flatMap((item) => rows(item, false, false)),
    ];
  }
  const leadsAlone = [...projects.values()][0]!.length < 2;
  return [
    ...pinnedEntries,
    // A lone chat leading Recents would otherwise sit under Pinned with no header of its own.
    ...(leadsAlone ? [{ type: "recents", key: "recents" } as const] : []),
    ...[...projects].flatMap(([fold, chats]): ReadonlyArray<DrawerChatsEntry> => {
      const first = chats[0]!;
      if (chats.length < 2) return rows(first, false, false);
      return [
        {
          type: "project",
          key: fold,
          projectKey: first.projectKey,
          name: first.projectKey === null ? null : first.projectName,
          open: open(fold),
        },
        ...(open(fold) ? chats.flatMap((item) => rows(item, false, true)) : []),
      ];
    }),
  ];
}
