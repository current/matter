import { isMatterBotFamilyThread } from "@t3tools/contracts/orchestrationV2";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { MatterThreadItem } from "@t3tools/client-runtime/matter/timeline-feed";

import type { ChatsListEntry } from "../chats/chatsTimeline";

type ChatEntry = Extract<ChatsListEntry, { type: "chat" }>;

/** The Timeline sections the Glass Bar's Chats page lifts into its cards: what is alive. */
const NOW = new Set(["needs", "working"]);

/**
 * Splits the Chats list for the Glass Bar: chats that need you or run become the page's cards,
 * in the list's own order; every other section stays a list, headers and all.
 */
export function splitNowEntries(entries: ReadonlyArray<ChatsListEntry>): {
  readonly now: ReadonlyArray<ChatEntry>;
  readonly rest: ReadonlyArray<ChatsListEntry>;
} {
  const now: ChatEntry[] = [];
  const rest: ChatsListEntry[] = [];
  let lifting = false;
  for (const entry of entries) {
    if (entry.type === "section") lifting = NOW.has(entry.section.kind);
    if (!lifting) rest.push(entry);
    else if (entry.type === "chat") now.push(entry);
  }
  return { now, rest };
}

/** Top-level chats with an agent that are still in play, newest first. */
export function agentChats(
  items: ReadonlyArray<MatterThreadItem>,
  shellByKey: ReadonlyMap<string, EnvironmentThreadShell>,
): MatterThreadItem[] {
  return items
    .filter((item) => {
      if (item.parentKey !== null || item.settled || item.snoozed) return false;
      const shell = shellByKey.get(item.key);
      return (
        shell !== undefined &&
        shell.archivedAt === null &&
        shell.deletedAt === null &&
        shell.delegatedFrom == null &&
        !isMatterBotFamilyThread(shell)
      );
    })
    .sort((left, right) => Date.parse(right.activityAt) - Date.parse(left.activityAt));
}

/** Two lists, each newest first, as one: the newest `limit` of either. */
export function mergeNewest<T extends { readonly time: number }>(
  left: ReadonlyArray<T>,
  right: ReadonlyArray<T>,
  limit: number,
): T[] {
  return [...left, ...right].sort((a, b) => b.time - a.time).slice(0, limit);
}

/** Whether every word of the query appears in one of the texts (case and accents ignored). */
export function matchesQuery(query: string, ...texts: ReadonlyArray<string | null>): boolean {
  const fold = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLocaleLowerCase();
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return false;
  const haystack = fold(texts.filter(Boolean).join(" "));
  return words.every((word) => haystack.includes(word));
}
