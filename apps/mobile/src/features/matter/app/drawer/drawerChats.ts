import {
  buildTimelineSections,
  type MatterThreadItem,
} from "@t3tools/client-runtime/matter/timeline-feed";

import {
  chatEntryFor,
  parentsWaitingOnChildren,
  type ChatsListEntry,
} from "../chats/chatsTimeline";

type ChatEntry = Extract<ChatsListEntry, { type: "chat" }>;

export type DrawerChatsEntry =
  | { readonly type: "pinned"; readonly key: "pinned"; readonly open: boolean }
  | { readonly type: "recents"; readonly key: "recents" }
  | (ChatEntry & { readonly pinned: boolean });

/**
 * The drawer's chats, as Claude's drawer lists them: Pinned (foldable), then Recents, one list in
 * the Timeline's order (Needs you and Active lead, then newest first). Snoozed and archived chats
 * stay out; they come back by themselves or through Search.
 */
export function buildDrawerChats(input: {
  readonly items: ReadonlyArray<MatterThreadItem>;
  readonly nowMs: number;
  readonly pinnedOpen: boolean;
}): ReadonlyArray<DrawerChatsEntry> {
  const needsChildParents = parentsWaitingOnChildren(input.items);
  const sections = buildTimelineSections(
    input.items.filter((item) => item.parentKey === null),
    { nowMs: input.nowMs, sort: "updated", projectFilter: null, filter: "all", needsChildParents },
  );
  const entry = (item: MatterThreadItem, pinned: boolean) => ({
    ...chatEntryFor(item, {
      nowMs: input.nowMs,
      childNeedsYou: needsChildParents.has(item.key),
      compact: true,
      last: false,
    }),
    pinned,
  });
  const pinned = sections.filter((section) => section.kind === "pinned").flatMap((s) => s.items);
  const recents = sections
    .filter(
      (section) =>
        section.kind !== "pinned" && section.kind !== "snoozed" && section.kind !== "settled",
    )
    .flatMap((section) => section.items);
  return [
    ...(pinned.length > 0
      ? [
          { type: "pinned" as const, key: "pinned" as const, open: input.pinnedOpen },
          ...(input.pinnedOpen ? pinned.map((item) => entry(item, true)) : []),
        ]
      : []),
    { type: "recents" as const, key: "recents" as const },
    ...recents.map((item) => entry(item, false)),
  ];
}
