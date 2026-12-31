import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ProjectedTurnItem,
  OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import type * as Threads from "../../orchestration-v2/ThreadManagementService.ts";

/** Enough messages to step past a memory upkeep turn and the host's own notes. */
const PAGE = 12;
const MAX_LENGTH = 160;

/** One line of a message's text: Markdown marks and links dropped, whitespace joined. */
function plainLine(text: string): string {
  const line = text
    .replace(/```[\s\S]*?(```|$)/g, " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, "")
    .replace(/[*_~`]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return line.length > MAX_LENGTH ? `${line.slice(0, MAX_LENGTH - 1).trimEnd()}…` : line;
}

/**
 * The conversation's newest line, as Messages shows it: the bot's answer or the user's words.
 * A memory upkeep turn, the host's own messages and progress notes never count.
 */
function conversationLine(items: readonly OrchestrationV2ProjectedTurnItem[]): string | null {
  const upkeepRuns = new Set(
    items.flatMap(({ item, memoryUpkeep }) => (memoryUpkeep && item.runId ? [item.runId] : [])),
  );
  for (const { item, memoryUpkeep } of [...items].sort((a, b) => b.position - a.position)) {
    if (memoryUpkeep || (item.runId !== null && upkeepRuns.has(item.runId))) continue;
    if (item.type === "assistant_message") {
      if (item.phase === "commentary") continue;
    } else if (item.type !== "user_message" || item.hidden || item.createdBy === "system") continue;
    const line = plainLine(item.text);
    if (line !== "") return line;
  }
  return null;
}

/** Main and its open topics, newest first by their last change. */
export function newestConversation(chats: readonly OrchestrationV2ThreadShell[]) {
  let newest: OrchestrationV2ThreadShell | null = null;
  for (const chat of chats) {
    if (chat.archivedAt !== null || chat.settledOverride === "settled" || chat.itemCount === 0)
      continue;
    if (newest === null || DateTime.isGreaterThan(chat.updatedAt, newest.updatedAt)) newest = chat;
  }
  return newest;
}

/**
 * Reads a conversation's newest line, once per change of the thread: the roster refreshes on
 * every run event, and a quiet bot's chat doesn't change between them.
 */
export function makeLastLineReader(threads: Threads.ThreadManagementServiceShape) {
  const cache = new Map<ThreadId, { readonly at: number; readonly line: string | null }>();
  return Effect.fn("MatterBotService.lastLine")(function* (
    chat: OrchestrationV2ThreadShell | null,
  ) {
    if (chat === null) return null;
    const at = DateTime.toEpochMillis(chat.updatedAt);
    const cached = cache.get(chat.id);
    if (cached?.at === at) return cached.line;
    const page = yield* threads
      .getTimelinePage(chat.id, {
        view: "messages",
        beforePosition: Number.MAX_SAFE_INTEGER,
        limit: PAGE,
      })
      .pipe(Effect.option);
    if (Option.isNone(page)) return cached?.line ?? null;
    const line = conversationLine(page.value.items);
    cache.set(chat.id, { at, line });
    return line;
  });
}
