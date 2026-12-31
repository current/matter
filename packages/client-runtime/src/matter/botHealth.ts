import type { MatterBotHealth } from "@t3tools/contracts/matterNativeBots";

import type { BotDayRow } from "./botDayBrief.ts";

type HealthBot = Pick<MatterBotHealth, "botId" | "name">;

export type BotHealthProblem = { readonly bot: HealthBot } & (
  | { readonly kind: "failures"; readonly count: number }
  | { readonly kind: "cap"; readonly cap: number; readonly raiseTo: number }
  | {
      readonly kind: "parked";
      readonly routineId: string;
      readonly routine: string;
      readonly resume: string;
    }
);

/** Half as much again and at least five turns past what today already used, so the bot can go on. */
const raisedBotCap = (cap: number, turns: number) =>
  Math.max(cap, turns) + Math.max(5, Math.ceil(cap / 2));

/** What keeps bots from being healthy. A routine someone paused is their choice, not a problem. */
export function botHealthProblems(health: readonly MatterBotHealth[]): readonly BotHealthProblem[] {
  return health.flatMap((bot): BotHealthProblem[] => [
    ...(bot.failures24h > 0 ? [{ bot, kind: "failures" as const, count: bot.failures24h }] : []),
    ...(bot.cap !== null && bot.suggestions.some((item) => item.kind === "cap")
      ? [{ bot, kind: "cap" as const, cap: bot.cap, raiseTo: raisedBotCap(bot.cap, bot.turns) }]
      : []),
    ...bot.parked.map(({ id, title, resume }) => ({
      bot,
      kind: "parked" as const,
      routineId: id,
      routine: title,
      resume,
    })),
  ]);
}

/** Routines that are switched off, each offered for review. */
export function botPausedRoutines(health: readonly MatterBotHealth[]) {
  return health.flatMap((bot) =>
    bot.suggestions.flatMap((item) =>
      item.kind === "routine" ? [{ bot: bot as HealthBot, id: item.id, title: item.title }] : [],
    ),
  );
}

/** How many of the day's rows are still to come or overdue, rather than already done. */
export function botDayDueCount(rows: readonly BotDayRow[]) {
  return rows.filter(
    ({ kind }) =>
      kind === "overdue" || kind === "dueToday" || kind === "nextRun" || kind === "nextCheck",
  ).length;
}
