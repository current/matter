import type {
  MatterRoutineWatchState,
  MessageId,
  ScheduledTask,
  ThreadId,
} from "@t3tools/contracts";
import { msg, type M } from "gt-react-native";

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

function date(at: string) {
  return new Date(at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
}

export function botWatchSummary(
  task: Pick<ScheduledTask, "matterWatch" | "lastRunAt" | "lastRunStatus">,
  m: M,
) {
  const watch: WatchState | undefined = task.matterWatch;
  if (!watch) return null;
  const turn = watch.lastTurn ?? watch.lastProblem;
  const failed = turn
    ? !["dispatching", "accepted", "completed"].includes(turn.status)
    : task.lastRunStatus === "failed";
  const problem = failed ? turn : watch.lastProblem;
  const earlier = problem && turn?.messageId !== problem.messageId ? problem : null;
  const runAt =
    turn?.startedAt ?? (failed || task.lastRunStatus === "running" ? task.lastRunAt : null);
  const run = turn ? m(labels[turn.status]) : failed ? m(msg("Run failed")) : m(msg("Running"));
  const checkAt = watch.checkedAt;
  const checkFailed = watch.failures > 0;
  const summary = [
    checkAt &&
      (!runAt || Date.parse(checkAt) > Date.parse(runAt)) &&
      [
        checkFailed
          ? m(msg("Check failed"))
          : runAt
            ? m(msg("Check succeeded"))
            : m(msg("Checked")),
        date(checkAt),
      ].join(" · "),
    runAt && [run, date(runAt)].join(" · "),
    earlier &&
      m(
        msg`Earlier problem · ${{ outcome: m(labels[earlier.status]) }} · ${{ date: date(earlier.startedAt) }}`,
      ),
  ]
    .filter(Boolean)
    .join("\n");
  return { summary, problem, failed: failed || checkFailed };
}
