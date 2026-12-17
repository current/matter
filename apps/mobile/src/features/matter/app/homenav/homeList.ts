import type { MatterThreadItem } from "@t3tools/client-runtime/matter/timeline-feed";
import { matterBotMainThreadId } from "@t3tools/contracts";

import { buildChatsList, type ChatsListEntry } from "../chats/chatsTimeline";

/** A bot as the home page lists it: once, as itself. */
export interface HomeBotRef {
  /** The row's key, never a thread's. */
  readonly key: string;
  readonly botId: string;
  readonly environmentId: string;
  readonly name: string;
}

/**
 * One row per bot, filed into the Timeline's sections like a chat: its conversations' newest
 * activity, needs you while any of them waits on you, running while any runs, unread while any
 * is. Built on the bot's Main where it is loaded, so the row opens and preloads there. A bot with
 * no conversation loaded yet has no row.
 */
export function homeBotItems(
  items: ReadonlyArray<MatterThreadItem>,
  bots: ReadonlyArray<HomeBotRef>,
): MatterThreadItem[] {
  return bots.flatMap((bot) => {
    const family = items.filter(
      (item) =>
        item.botId === bot.botId && item.ref.environmentId === bot.environmentId && !item.settled,
    );
    const main = matterBotMainThreadId(bot.botId);
    const base =
      family.find((item) => item.ref.threadId === main) ??
      family.find((item) => item.parentKey === null) ??
      family[0];
    if (base === undefined) return [];
    const needs = family.find((item) => item.attention === "needs");
    const running = family.find((item) => item.attention === "running");
    const newest = family.reduce((left, right) =>
      Date.parse(right.activityAt) > Date.parse(left.activityAt) ? right : left,
    );
    return [
      {
        ...base,
        key: bot.key,
        title: bot.name,
        parentKey: null,
        botId: null,
        projectKey: null,
        projectName: null,
        pinned: false,
        snoozed: false,
        attention: needs ? "needs" : running ? "running" : base.attention,
        needsKind: needs?.needsKind ?? null,
        runningSince: running?.runningSince ?? null,
        waitsOnBackground: running ? running.waitsOnBackground : false,
        failed: newest.failed,
        unread: family.some((item) => item.unread),
        activityAt: newest.activityAt,
      },
    ];
  });
}

/**
 * The home page's rows, as Messages lists conversations: one flat list with no headers, in the
 * Timeline's order (needs you, pinned, running, then newest first, then Snoozed and Archived), every
 * row on two lines. Archived ends in a "Show more" row while it holds more than it shows.
 */
export function buildHomeList(input: {
  readonly items: ReadonlyArray<MatterThreadItem>;
  readonly nowMs: number;
  readonly archived?: { readonly limit: number; readonly total: number };
}): ReadonlyArray<ChatsListEntry> {
  return buildChatsList({ ...input, folds: "open" }).flatMap((entry): ChatsListEntry[] => {
    if (entry.type === "section") return [];
    return [entry.type === "chat" ? { ...entry, compact: false } : entry];
  });
}

/**
 * The account disc's symbol: the first name's initial in a circle (SF Symbols draws a-z), else a
 * person, as an account button with no picture shows.
 */
export function homeAccountSymbol(firstName: string | null): string {
  const initial = firstName?.trim().normalize("NFD").charAt(0).toLowerCase() ?? "";
  return /^[a-z]$/.test(initial) ? `${initial}.circle` : "person.crop.circle";
}

export type HomeRowDay = "today" | "yesterday" | "week" | "year" | "older";

/**
 * How Messages dates a row: the time today, then Yesterday, the weekday within a week, the month
 * and day this year, then a full date.
 */
export function homeRowDay(activityAt: string, nowMs: number): HomeRowDay {
  const then = new Date(activityAt);
  const now = new Date(nowMs);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const at = then.getTime();
  if (at >= startOfToday) return "today";
  const day = 24 * 60 * 60 * 1000;
  // Calendar days, so a change to or from summer time never moves a row a day.
  const startOfThen = new Date(then.getFullYear(), then.getMonth(), then.getDate()).getTime();
  const days = Math.round((startOfToday - startOfThen) / day);
  if (days <= 1) return "yesterday";
  if (days < 7) return "week";
  return then.getFullYear() === now.getFullYear() ? "year" : "older";
}
