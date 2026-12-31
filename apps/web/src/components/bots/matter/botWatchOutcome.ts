import {
  botWatchProgress,
  formatCheckWindow,
  originalReply,
  watchRetryLabels,
} from "@t3tools/client-runtime/matter/bot-watch";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import { msg } from "gt-react";
import type { MessageResolver } from "../../../i18n/messages";

const watchTurnLabels = {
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
  "matterWatch" | "matterIncident" | "lastRunStatus" | "lastRunAt" | "lastRunError"
>;

export interface RoutineProblem {
  kind: "missed" | "check" | "turn" | "scheduler";
  identity: readonly string[] | null;
  label: string;
  date: string | null;
  error: string | null;
  recovered: boolean;
  history?: string;
}

export function botWatchOutcome(
  task: WatchTask,
  format: (at: string, timeOnly?: boolean) => string,
  m: MessageResolver,
) {
  const progress = botWatchProgress(task);
  const incident = task.matterIncident;
  const schedulerFailed = task.lastRunStatus === "failed";
  if (!progress && !incident && !schedulerFailed) return null;

  const turn = progress?.turn;
  const failedTurn = progress?.failed ? turn : progress?.earlier;
  const missedLatest =
    incident?.kind === "missed" &&
    (!task.lastRunAt || Date.parse(incident.occurredAt) > Date.parse(task.lastRunAt));
  const issues: RoutineProblem[] = [];
  if (incident?.kind === "missed") {
    issues.push({
      kind: "missed",
      identity: [incident.id],
      label: m(msg("Missed run")),
      date: format(incident.occurredAt),
      error: schedulerFailed && missedLatest ? task.lastRunError : null,
      recovered: false,
    });
  } else if (incident || progress?.checkFailed) {
    const at = incident?.occurredAt ?? progress?.checkAt;
    const label =
      incident?.kind === "gmail_check_failed"
        ? m(msg("Gmail check failed"))
        : incident?.kind === "page_check_failed"
          ? m(msg("Page check failed"))
          : m(msg("Check failed"));
    const window = incident ? formatCheckWindow(incident, format) : at ? format(at) : null;
    const failures = incident && incident.count > 1 ? `${label} ×${incident.count}` : label;
    issues.push({
      kind: "check",
      identity: incident ? [incident.id] : at ? [at] : null,
      label: incident?.recoveredAt ? m(msg("Check recovered")) : failures,
      date: incident?.recoveredAt ? format(incident.recoveredAt) : window,
      error: progress?.checkError ?? null,
      recovered: !!incident?.recoveredAt,
      ...(incident?.recoveredAt ? { history: [failures, window].filter(Boolean).join(" · ") } : {}),
    });
  }

  // A host can report a skipped or held slot without changing lastRunAt or the turn.
  // Without an occurrence ID neither a date nor a durable acknowledgement is safe.
  const turnError = schedulerFailed && !missedLatest && failedTurn?.startedAt === task.lastRunAt;
  if (
    schedulerFailed &&
    !turnError &&
    !missedLatest &&
    (!progress?.checkFailed || (task.lastRunError && task.lastRunError !== progress.checkError))
  ) {
    issues.push({
      kind: "scheduler",
      identity: null,
      label: m(msg("Scheduler error")),
      date: null,
      error: task.lastRunError,
      recovered: false,
    });
  }
  if (failedTurn) {
    const retry = progress?.retry;
    const original = m(watchTurnLabels[failedTurn.status]);
    issues.push({
      kind: "turn",
      identity: [failedTurn.messageId, failedTurn.startedAt, failedTurn.status],
      label: retry ? m(watchRetryLabels[retry.status]) : original,
      date: format(retry?.startedAt ?? failedTurn.startedAt),
      ...(retry
        ? { history: [m(originalReply(original)), format(failedTurn.startedAt)].join(" · ") }
        : {}),
      error: !retry && turnError ? task.lastRunError : null,
      recovered: retry?.status === "completed",
    });
  }

  const checkAt = progress?.checkAt;
  const run =
    turn && !progress?.failed
      ? m(watchTurnLabels[turn.status])
      : !turn && task.lastRunStatus === "running"
        ? m(msg("Running"))
        : null;
  const runAt = progress?.runAt;
  const primary = issues.find((issue) => !issue.recovered);
  const recoveredAt = incident?.recoveredAt && format(incident.recoveredAt);
  const lead = primary ?? issues[0];
  const label = lead?.label ?? run ?? (checkAt ? m(msg("Checked")) : m(msg("Not checked yet")));
  const activity = [
    run && issues.length > 0 && run,
    run && runAt && format(runAt),
    !progress?.checkFailed &&
      (!incident || incident.recoveredAt) &&
      checkAt &&
      progress?.showCheck &&
      format(checkAt) !== recoveredAt &&
      (!run && !issues.length
        ? format(checkAt)
        : m(msg`Check succeeded · ${{ date: format(checkAt) }}`)),
  ]
    .filter(Boolean)
    .join(" · ");
  const details = [
    lead?.date,
    lead?.history,
    lead?.error,
    ...issues.flatMap((issue) =>
      issue === lead ? [] : [issue.label, issue.date, issue.history, issue.error],
    ),
    activity,
  ]
    .filter(Boolean)
    .join(" · ");
  return { label, details, problem: progress?.problem, failed: !!primary, issues, activity };
}

export function routineReviewKey(
  environmentId: EnvironmentId,
  task: Pick<ScheduledTask, "botId" | "id" | "createdAt" | "projectId" | "threadId">,
  issue: RoutineProblem,
) {
  return (
    issue.identity &&
    JSON.stringify([
      environmentId,
      task.botId,
      task.id,
      task.createdAt,
      task.projectId,
      task.threadId,
      issue.kind,
      ...issue.identity,
    ])
  );
}
