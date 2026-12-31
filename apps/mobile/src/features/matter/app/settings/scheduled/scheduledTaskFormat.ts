import {
  reportedScheduledRunStatus,
  type ScheduledTask,
  type ScheduledTaskThreadMode,
} from "@t3tools/contracts/scheduledTask";
import { scheduleTimeZoneLabel } from "@t3tools/client-runtime/scheduled-task-time-zone";
import { msg, part, plural } from "gt-react-native";

import type { MessageResolver } from "../../../../../i18n/messages";
import { formatScheduledTaskInterval } from "../../../../settings/scheduledTaskPresentation";
import {
  botWatchSummary,
  routineDate,
  routineProblemDate,
  routineNext,
} from "../../bots/botWatchSummary";
import { describeMatterTrigger } from "./matterRoutineTriggerDraft";

export const WEEK_DAYS = [1, 2, 3, 4, 5, 6, 0] as const;
export const WEEKDAYS = [1, 2, 3, 4, 5] as const;

export const THREAD_MODE_LABELS: Record<ScheduledTaskThreadMode, string> = {
  new_thread: msg("New Chat Each Run"),
  fresh_session: msg("One Chat, Fresh Session"),
  continue: msg("One Chat, Same Conversation"),
};

export const THREAD_MODES = ["new_thread", "fresh_session", "continue"] as const;

// 2024-01-07 was a Sunday, so day index 0 to 6 maps onto Sunday to Saturday.
export function weekdayLabel(index: number, locale: string, width: "short" | "long" = "short") {
  return new Intl.DateTimeFormat(locale, { weekday: width, timeZone: "UTC" }).format(
    Date.UTC(2024, 0, 7 + index),
  );
}

export function isWeekdays(weekdays: ReadonlyArray<number>): boolean {
  const days = new Set(weekdays);
  return days.size === 5 && WEEKDAYS.every((day) => days.has(day));
}

export function repeatLabel(
  weekdays: ReadonlyArray<number>,
  resolve: MessageResolver,
  locale: string,
): string {
  const days = new Set(weekdays);
  if (days.size === 7) return resolve(msg("Every Day"));
  if (isWeekdays(weekdays)) return resolve(msg("Weekdays"));
  return (
    WEEK_DAYS.filter((day) => days.has(day))
      .map((day) => weekdayLabel(day, locale))
      .join(", ") || resolve(msg("Choose Days"))
  );
}

// A stored wall time names no date or zone, so format it in UTC where nothing can shift it.
export function formatTimeOfDay(value: string): string {
  const [hours, minutes] = value.split(":").map(Number);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return value;
  return new Date(Date.UTC(2000, 0, 1, hours ?? 9, minutes ?? 0)).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
  });
}

// Native pickers read local hours, and 2000-01-01 has no DST change in any zone, unlike today.
export function timeOfDayDate(value: string): Date {
  const [hours, minutes] = value.split(":").map(Number);
  const time = new Date(2000, 0, 1);
  time.setHours(
    Number.isInteger(hours) ? (hours ?? 9) : 9,
    Number.isInteger(minutes) ? (minutes ?? 0) : 0,
    0,
    0,
  );
  return time;
}

export function timeOfDayFromDate(date: Date): string {
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

export function describeSchedule(
  task: ScheduledTask,
  timeZone: string | undefined,
  resolve: MessageResolver,
  locale: string,
): string {
  const schedule = scheduleLabel(task, timeZone, resolve, locale);
  if (!task.botId) return schedule;
  const count = task.matterInputs?.files.length ?? 0;
  const inputs = task.matterInputs?.invalid
    ? resolve(msg("Saved inputs need attention"))
    : count
      ? resolve(
          msg`${plural({ count }, { one: part`${{ count }} saved input`, other: part`${{ count }} saved inputs` })}`,
        )
      : null;
  return inputs ? [schedule, inputs].join(" · ") : schedule;
}

function scheduleLabel(
  task: ScheduledTask,
  timeZone: string | undefined,
  resolve: MessageResolver,
  locale: string,
): string {
  const matter = describeMatterTrigger(task, resolve);
  if (matter !== null) return matter;
  if (task.schedule.type === "webhook") return resolve(msg("On webhook"));
  if (task.schedule.type === "once") {
    const runAt = new Date(task.schedule.runAt);
    return resolve(
      msg`Once, ${{ date: runAt.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" }) }} at ${{ time: runAt.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) }}`,
    );
  }
  if (task.schedule.type === "interval")
    return formatScheduledTaskInterval(task.schedule.everyMs, resolve);
  const days = task.schedule.weekdays?.length
    ? repeatLabel(task.schedule.weekdays, resolve, locale)
    : resolve(msg("Every Day"));
  const zone = scheduleTimeZoneLabel(timeZone, task.nextRunAt);
  const time = formatTimeOfDay(task.schedule.timeOfDay);
  return zone === undefined
    ? resolve(msg`${{ days }} at ${{ time }}`)
    : resolve(msg`${{ days }} at ${{ time }} ${{ zone }}`);
}

/** The last run in the Mac's words; null before the first one. */
export function scheduledRunState(
  task: Pick<ScheduledTask, "lastRunAt" | "lastRunStatus" | "lastRunQueued" | "lastRunInProgress">,
  m: MessageResolver,
) {
  const status = reportedScheduledRunStatus(task);
  if (status === "never") return null;
  const word = m(
    {
      queued: msg({ context: "scheduled task run status" })`Queued`,
      running: msg({ context: "scheduled task run status" })`Running`,
      succeeded: msg("Succeeded"),
      failed: msg({ context: "scheduled task run status" })`Failed`,
    }[status],
  );
  return {
    status,
    word,
    line: task.lastRunAt ? `${word} · ${routineDate(task.lastRunAt)}` : word,
  };
}

export function scheduledRoutineStatus(task: ScheduledTask, m: MessageResolver) {
  if (!task.botId) return null;
  const watch = botWatchSummary(task, m);
  const warnings: string[] = [];
  const history: string[] = [];
  for (const problem of watch.problems) {
    const line = [problem.title, routineProblemDate(problem), problem.history, problem.detail]
      .filter(Boolean)
      .join(" · ");
    if (problem.recoveredAt) history.push(line);
    else warnings.push(line);
  }
  const turn = task.matterWatch?.lastTurn?.status;
  return {
    warning: warnings.join("\n"),
    activity: [...history, watch.activity].filter(Boolean).join("\n"),
    next: routineNext(task, true, m),
    confirmRun:
      warnings.length > 0 ||
      task.lastRunStatus === "running" ||
      turn === "accepted" ||
      turn === "dispatching",
  };
}
