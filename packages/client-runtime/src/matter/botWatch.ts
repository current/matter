import type { ScheduledTask } from "@t3tools/contracts";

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
