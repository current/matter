import type { MatterBotHealth } from "@t3tools/contracts";

import type { BotDayRow } from "./botDayBrief.ts";

type HealthBot = Pick<MatterBotHealth, "botId" | "name">;

export type BotHealthProblem = { readonly bot: HealthBot } & (
  | { readonly kind: "failures"; readonly count: number }
  | { readonly kind: "cap"; readonly cap: number }
  | {
      readonly kind: "parked";
      readonly routineId: string;
      readonly routine: string;
      readonly resume: string;
    }
);

/** What keeps bots from being healthy. A routine someone paused is their choice, not a problem. */
export function botHealthProblems(health: readonly MatterBotHealth[]): readonly BotHealthProblem[] {
  return health.flatMap((bot): BotHealthProblem[] => [
    ...(bot.failures24h > 0 ? [{ bot, kind: "failures" as const, count: bot.failures24h }] : []),
    ...(bot.cap !== null && bot.suggestions.some((item) => item.kind === "cap")
      ? [{ bot, kind: "cap" as const, cap: bot.cap }]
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
