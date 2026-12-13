import type { ScheduledTask } from "@t3tools/contracts";

let localDay: Intl.DateTimeFormat | undefined;

function sameLocalDay(left: string, right: string) {
  localDay ??= new Intl.DateTimeFormat("en-US");
  const a = Date.parse(left);
  const b = Date.parse(right);
  return Number.isFinite(a) && Number.isFinite(b) && localDay.format(a) === localDay.format(b);
}

export function formatCheckWindow(
  incident: NonNullable<ScheduledTask["matterIncident"]>,
  format: (at: string, timeOnly: boolean) => string,
) {
  const { occurredAt, observedAt, recoveredAt, count } = incident;
  const start = format(occurredAt, !!recoveredAt && sameLocalDay(occurredAt, recoveredAt));
  if (count < 2 || observedAt === occurredAt) return start;
  const end = format(observedAt, sameLocalDay(occurredAt, observedAt));
  return start === end ? start : [start, end].join(" – ");
}

export function botWatchProgress(
  task: Pick<ScheduledTask, "matterWatch" | "lastRunAt" | "lastRunStatus">,
) {
  const watch = task.matterWatch;
  if (!watch) return null;
  const turn = watch.lastTurn ?? watch.lastProblem;
  const failed = turn
    ? !["dispatching", "accepted", "completed"].includes(turn.status)
    : task.lastRunStatus === "failed";
  const problem = failed ? turn : watch.lastProblem;
  const runAt =
    turn?.startedAt ?? (failed || task.lastRunStatus === "running" ? task.lastRunAt : null);
  const checkAt = watch.checkedAt;
  const checkFailed = watch.failures > 0;
  return {
    turn,
    failed,
    runAt,
    checkAt,
    checkFailed,
    // Dispatch can fail before the host creates a message. Never offer a jump to a reserved ID.
    problem: problem?.status === "dispatch_failed" ? undefined : problem,
    earlier: problem && problem.messageId !== turn?.messageId ? problem : null,
    showCheck: checkFailed || (!!checkAt && (!runAt || Date.parse(checkAt) > Date.parse(runAt))),
    checkError: checkFailed ? watch.error : null,
  };
}

export { buildBotDayBrief, type BotDayRow } from "./botDayBrief.ts";
