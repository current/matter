import type { MatterThreadItem } from "@t3tools/client-runtime/matter/timeline-feed";
import { matterBotMainThreadId } from "@t3tools/contracts";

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

export type HomeRowDay = "today" | "yesterday" | "week" | "older";

/** How Messages dates a row: the time today, then Yesterday, the weekday, then a date. */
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
  return days < 7 ? "week" : "older";
}
