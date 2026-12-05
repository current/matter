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

/** The fold key of a project's section; each project folds on its own. */
export function projectFold(projectKey: string | null): string {
  return `project:${projectKey ?? "none"}`;
}

/**
 * The drawer's chats: Pinned (foldable), then Recents in the Timeline's order. Once two chats
 * share a project, Recents files them under their projects, each led by its most pressing chat
 * and folding on its own, as Files does its locations. Snoozed and archived chats stay out; they
 * come back by themselves or through Search.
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
  const entry = (item: MatterThreadItem, pinned: boolean, grouped: boolean): DrawerChatEntry => {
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
    return { ...chat, pinned, grouped, preview, time: chatRowTime(item.activityAt, input.nowMs) };
  };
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
          ...(open(PINNED_FOLD) ? pinned.map((item) => entry(item, true, false)) : []),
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
      ...recents.map((item) => entry(item, false, false)),
    ];
  }
  return [
    ...pinnedEntries,
    ...[...projects].flatMap(([fold, chats]): ReadonlyArray<DrawerChatsEntry> => {
      const first = chats[0]!;
      return [
        {
          type: "project",
          key: fold,
          projectKey: first.projectKey,
          name: first.projectKey === null ? null : first.projectName,
          open: open(fold),
        },
        ...(open(fold) ? chats.map((item) => entry(item, false, true)) : []),
      ];
    }),
  ];
}
