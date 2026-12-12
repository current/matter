import { botWatchProgress } from "@t3tools/client-runtime/matter/bot-watch";
import type { ScheduledTask } from "@t3tools/contracts";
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

function date(at: string) {
  return new Date(at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
}

export function botWatchSummary(
  task: Pick<ScheduledTask, "matterWatch" | "lastRunAt" | "lastRunStatus">,
  m: M,
) {
  const progress = botWatchProgress(task);
  if (!progress) return null;
  const { turn, failed, problem, earlier, checkAt, checkFailed, runAt, showCheck, checkError } =
    progress;
  const run = turn ? m(labels[turn.status]) : failed ? m(msg("Run failed")) : m(msg("Running"));
  const summary = [
    showCheck &&
      [
        checkFailed
          ? m(msg("Check failed"))
          : runAt
            ? m(msg("Check succeeded"))
            : m(msg("Checked")),
        checkAt && date(checkAt),
        checkError,
      ]
        .filter(Boolean)
        .join(" · "),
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
