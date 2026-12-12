import type {
  MatterRoutineWatchState,
  MessageId,
  ScheduledTask,
  ThreadId,
} from "@t3tools/contracts";
import { msg } from "gt-react";
import type { MessageResolver } from "../../../i18n/messages";

type WatchTurn = {
  readonly startedAt: string;
  readonly threadId: ThreadId;
  readonly messageId: MessageId;
  readonly status: keyof typeof labels;
};

type WatchState = MatterRoutineWatchState & {
  readonly lastTurn?: WatchTurn;
  readonly lastProblem?: WatchTurn;
};

const labels = {
  dispatching: msg("Sending to chat"),
  dispatch_failed: msg("Couldn’t start task"),
  accepted: msg("Task accepted · Awaiting reply"),
  completed: msg("Reply completed"),
  failed: msg("Reply failed"),
  interrupted: msg("Reply interrupted"),
  cancelled: msg("Reply cancelled"),
  rolled_back: msg("Reply rolled back"),
  stale: msg("Reply unconfirmed"),
};

type WatchTask = Pick<
  ScheduledTask,
  "matterWatch" | "lastRunStatus" | "lastRunAt" | "lastRunError"
>;

export function botWatchOutcome(
  task: WatchTask,
  format: (at: string) => string,
  m: MessageResolver,
) {
  const watch: WatchState | undefined = task.matterWatch;
  if (!watch) return null;
  const turn = watch.lastTurn ?? watch.lastProblem;
  const failed = turn
    ? !["dispatching", "accepted", "completed"].includes(turn.status)
    : task.lastRunStatus === "failed";
  const problem = failed ? turn : watch.lastProblem;
  const earlier = problem && problem.messageId !== turn?.messageId ? problem : null;
  // Quiet checks advance checkedAt alone. A turn error can also appear in watch.error.
  const checkFailed = watch.failures > 0;
  const run = turn
    ? m(labels[turn.status])
    : failed
      ? m(msg("Run failed"))
      : task.lastRunStatus === "running"
        ? m(msg("Running"))
        : null;
  const at = turn?.startedAt ?? task.lastRunAt;
  const checkAt = watch.checkedAt;
  const label = checkFailed
    ? m(msg("Check failed"))
    : (run ?? (checkAt ? m(msg("Checked")) : m(msg("Not checked yet"))));
  const details = [
    checkFailed && checkAt && format(checkAt),
    checkFailed && run,
    run && at && format(at),
    !turn && failed && task.lastRunError,
    earlier &&
      m(
        msg`Earlier problem · ${{ outcome: m(labels[earlier.status]) }} · ${{ date: format(earlier.startedAt) }}`,
      ),
    !checkFailed &&
      checkAt &&
      (!run
        ? format(checkAt)
        : at &&
          Date.parse(checkAt) > Date.parse(at) &&
          m(msg`Check succeeded · ${{ date: format(checkAt) }}`)),
    checkFailed && watch.error,
  ]
    .filter(Boolean)
    .join(" · ");
  return { label, details, problem, failed: failed || checkFailed };
}
