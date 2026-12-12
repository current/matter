import { botWatchProgress } from "@t3tools/client-runtime/matter/bot-watch";
import type { ScheduledTask } from "@t3tools/contracts";
import { msg } from "gt-react";
import type { MessageResolver } from "../../../i18n/messages";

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
  const progress = botWatchProgress(task);
  if (!progress) return null;
  const {
    turn,
    failed,
    problem,
    earlier,
    checkAt,
    checkFailed,
    runAt: at,
    showCheck,
    checkError,
  } = progress;
  const run = turn
    ? m(labels[turn.status])
    : failed
      ? m(msg("Run failed"))
      : task.lastRunStatus === "running"
        ? m(msg("Running"))
        : null;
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
      showCheck &&
      (!run ? format(checkAt) : m(msg`Check succeeded · ${{ date: format(checkAt) }}`)),
    checkError,
  ]
    .filter(Boolean)
    .join(" · ");
  return { label, details, problem, failed: failed || checkFailed };
}
