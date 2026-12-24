import { compactAge } from "@t3tools/client-runtime/matter/timeline-feed";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";

import { scopedThreadKey } from "../../../../lib/scopedEntities";
import { buildMatterTimelineItems } from "../../timeline/matterTimelineList";
import { chatRowTime } from "../chats/chatRowTime";
import { chatEntries, type ChatsListEntry } from "../chats/chatsTimeline";

type ChatEntry = Extract<ChatsListEntry, { type: "chat" }>;
export type ArchivedPageEntry = ChatEntry | Extract<ChatsListEntry, { type: "more" }>;

/**
 * The Archived page's rows: the Chats list's Archived section (newest first, with its Show more
 * row), drawn at full strength, since on its own page every row is archived and none is quieter
 * than the rest. `count` includes archived chats not paged in yet.
 */
export function archivedPageEntries(entries: ReadonlyArray<ChatsListEntry>): {
  readonly rows: ReadonlyArray<ArchivedPageEntry>;
  readonly count: number;
} {
  const start = entries.findIndex(
    (entry) => entry.type === "section" && entry.section.kind === "settled",
  );
  const header = entries[start];
  if (header?.type !== "section") return { rows: [], count: 0 };
  const rows: ArchivedPageEntry[] = [];
  for (const entry of entries.slice(start + 1)) {
    if (entry.type === "section") break;
    rows.push(
      entry.type === "chat" ? { ...entry, item: { ...entry.item, settled: false } } : entry,
    );
  }
  return { rows, count: header.count };
}

/**
 * Hidden chats as rows, most recently hidden first, each timed from when it was hidden. They draw
 * like the Archived page's rows: one line, at full strength even when also archived.
 * Subagents and delegated tasks stay with their chat, as in every other list, and a bot's
 * conversations with the bot.
 */
export function hiddenChatEntries(input: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly projectNameByKey: ReadonlyMap<string, string>;
  readonly nowMs: number;
}): ReadonlyArray<ChatEntry> {
  const hiddenAt = new Map<string, string>();
  const shown = input.threads.flatMap((thread) => {
    if (thread.archivedAt === null) return [];
    hiddenAt.set(scopedThreadKey(thread.environmentId, thread.id), thread.archivedAt);
    // The Timeline's items leave hidden threads out; here they are the list.
    return [{ ...thread, archivedAt: null }];
  });
  const items = [
    ...buildMatterTimelineItems({
      threads: shown,
      projectNameByKey: input.projectNameByKey,
      nowIso: new Date(input.nowMs).toISOString(),
    }).values(),
  ]
    .filter((item) => item.parentKey === null && item.botId == null)
    .sort(
      (left, right) =>
        timestamp(hiddenAt.get(right.key)) - timestamp(hiddenAt.get(left.key)) ||
        left.title.localeCompare(right.title),
    );
  const { entryFor } = chatEntries(items, input.nowMs);
  return items.map((item) => {
    const hidden = hiddenAt.get(item.key) ?? null;
    return {
      ...entryFor({ ...item, settled: false }, true),
      state: { tone: "idle", age: compactAge(hidden, input.nowMs) },
      preview: { kind: "none" },
      time: chatRowTime(hidden, input.nowMs),
    };
  });
}

function timestamp(iso: string | undefined): number {
  const at = iso === undefined ? Number.NaN : Date.parse(iso);
  return Number.isFinite(at) ? at : 0;
}
