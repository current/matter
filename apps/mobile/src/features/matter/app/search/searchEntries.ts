import { stripReplyMarkdownToPlainText } from "@t3tools/client-runtime/matter/message-reply";
import type { MatterThreadItem } from "@t3tools/client-runtime/matter/timeline-feed";

/** What the search looks through: everything, chat titles (with project and branch), or messages. */
export type SearchScope = "all" | "chats" | "messages";

export interface SearchMessageHit {
  readonly item: MatterThreadItem;
  readonly snippet: string;
  readonly messageId: string | null;
}

export type SearchEntry =
  | { readonly type: "header"; readonly key: string; readonly kind: SearchHeaderKind }
  | { readonly type: "recent"; readonly key: string; readonly query: string }
  | {
      readonly type: "chat";
      readonly key: string;
      readonly item: MatterThreadItem;
      readonly last: boolean;
    }
  | {
      readonly type: "message";
      readonly key: string;
      readonly hit: SearchMessageHit;
      readonly last: boolean;
    }
  | { readonly type: "status"; readonly key: string; readonly kind: "searching" | "failed" };

export type SearchHeaderKind = "recentSearches" | "recentChats" | "chats" | "messages";

function rows<T>(
  list: ReadonlyArray<T>,
  make: (value: T, last: boolean) => SearchEntry,
): SearchEntry[] {
  return list.map((value, index) => make(value, index === list.length - 1));
}

/**
 * The search page's rows. Before typing: recent searches, then recent chats. While typing:
 * matching chats, then message matches, each in its own section and limited by the scope.
 * A chat already listed for its title is not repeated for a message.
 */
export function buildSearchEntries(input: {
  readonly query: string;
  readonly scope: SearchScope;
  readonly recentSearches: ReadonlyArray<string>;
  readonly recentChats: ReadonlyArray<MatterThreadItem>;
  readonly chats: ReadonlyArray<MatterThreadItem>;
  readonly messages: ReadonlyArray<SearchMessageHit>;
  readonly messagesPending: boolean;
  readonly messagesFailed: boolean;
}): ReadonlyArray<SearchEntry> {
  if (input.query.trim() === "") {
    return [
      ...(input.recentSearches.length > 0
        ? [
            { type: "header", key: "header:recentSearches", kind: "recentSearches" } as const,
            ...input.recentSearches.map((query): SearchEntry => ({
              type: "recent",
              key: `recent:${query}`,
              query,
            })),
          ]
        : []),
      ...(input.recentChats.length > 0
        ? [
            { type: "header", key: "header:recentChats", kind: "recentChats" } as const,
            ...rows(input.recentChats, (item, last) => ({
              type: "chat",
              key: `chat:${item.key}`,
              item,
              last,
            })),
          ]
        : []),
    ];
  }
  const chats = input.scope === "messages" ? [] : input.chats;
  const listed = new Set(chats.map((item) => item.key));
  const messages =
    input.scope === "chats" ? [] : input.messages.filter((hit) => !listed.has(hit.item.key));
  const status: SearchEntry[] =
    input.scope === "chats"
      ? []
      : input.messagesPending && messages.length === 0
        ? [{ type: "status", key: "status:searching", kind: "searching" }]
        : input.messagesFailed && messages.length === 0
          ? [{ type: "status", key: "status:failed", kind: "failed" }]
          : [];
  return [
    ...(chats.length > 0
      ? [
          { type: "header", key: "header:chats", kind: "chats" } as const,
          ...rows(chats, (item, last) => ({ type: "chat", key: `chat:${item.key}`, item, last })),
        ]
      : []),
    ...(messages.length > 0 || status.length > 0
      ? [
          { type: "header", key: "header:messages", kind: "messages" } as const,
          ...rows(messages, (hit, last) => ({
            type: "message",
            key: `message:${hit.item.key}`,
            hit,
            last,
          })),
          ...status,
        ]
      : []),
  ];
}

/**
 * The snippet split at each word of the query (matched without case), so the matches can be
 * set in bold, as Messages and Mail show them.
 */
export function highlightParts(
  text: string,
  query: string,
): ReadonlyArray<{ readonly text: string; readonly match: boolean; readonly start: number }> {
  const words = [...new Set(query.toLocaleLowerCase().split(/\s+/).filter(Boolean))];
  if (words.length === 0) return [{ text, match: false, start: 0 }];
  const lower = text.toLocaleLowerCase();
  const parts: { text: string; match: boolean; start: number }[] = [];
  let index = 0;
  while (index < text.length) {
    let found = -1;
    let length = 0;
    for (const word of words) {
      const at = lower.indexOf(word, index);
      if (at !== -1 && (found === -1 || at < found || (at === found && word.length > length))) {
        found = at;
        length = word.length;
      }
    }
    if (found === -1) {
      parts.push({ text: text.slice(index), match: false, start: index });
      break;
    }
    if (found > index) parts.push({ text: text.slice(index, found), match: false, start: index });
    parts.push({ text: text.slice(found, found + length), match: true, start: found });
    index = found + length;
  }
  return parts;
}

/** A message match as one line of prose: Markdown dropped, list items run on with a dot. */
export function snippetText(markdown: string): string {
  return stripReplyMarkdownToPlainText(markdown)
    .replace(/^(…?)[-*+]\s+/, "$1")
    .replace(/\s[-*+]\s+/g, " · ");
}
