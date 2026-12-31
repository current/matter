import {
  botWatchProgress,
  formatCheckWindow,
  originalReply,
  watchRetryLabels,
} from "@t3tools/client-runtime/matter/bot-watch";
import type {
  MatterRoutineIncident,
  MatterRoutineWatchState,
} from "@t3tools/contracts/matterRoutineTriggers";
import type { OrchestrationV2ConversationMessage } from "@t3tools/contracts/orchestrationV2";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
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

const incidentLabels = {
  missed: msg("Missed run"),
  page_check_failed: msg("Page check failed"),
  gmail_check_failed: msg("Gmail check failed"),
  check: msg("Check failed"),
};

type Turn = NonNullable<MatterRoutineWatchState["lastTurn"]>;

export interface RoutineProblem {
  readonly id: readonly string[] | null;
  readonly kind: MatterRoutineIncident["kind"] | "check" | "turn" | "scheduler";
  readonly title: string;
  readonly at: string | null;
  readonly detail: string | null;
  readonly turn?: Turn;
  readonly recoveredAt?: string | null;
  readonly window?: string;
  readonly history?: string;
}

export function routineDate(at: string, timeOnly = false) {
  return new Date(at).toLocaleString(
    [],
    timeOnly ? { timeStyle: "short" } : { dateStyle: "medium", timeStyle: "short" },
  );
}

export function routineProblemDate(problem: RoutineProblem) {
  const at = problem.recoveredAt ?? problem.at;
  return problem.window ?? (at && routineDate(at));
}

export function routineReviewKey(
  environmentId: string,
  botId: string,
  task: Pick<ScheduledTask, "id" | "createdAt" | "projectId" | "threadId">,
  problem: RoutineProblem,
) {
  if (!problem.id) return null;
  return JSON.stringify([
    environmentId,
    botId,
    task.id,
    task.createdAt,
    task.projectId,
    task.threadId,
    problem.kind,
    ...problem.id,
  ]);
}

export function routineOriginalAvailable(
  task: Pick<ScheduledTask, "id" | "threadId">,
  turn: Turn,
  message:
    | Pick<
        OrchestrationV2ConversationMessage,
        "id" | "threadId" | "scheduledTaskId" | "role" | "runId"
      >
    | undefined,
  hasEarlier: boolean,
) {
  if (turn.threadId !== task.threadId || turn.status === "dispatch_failed") return false;
  // A stale dispatch without a confirmed run may have reserved an ID but never posted.
  if (!message) return hasEarlier && (turn.status !== "stale" || turn.runId !== null);
  return (
    message.role === "user" &&
    message.threadId === turn.threadId &&
    message.id === turn.messageId &&
    message.scheduledTaskId === task.id &&
    (!turn.runId || !message.runId || turn.runId === message.runId)
  );
}

export function routineNext(
  task: Pick<
    ScheduledTask,
    "schedule" | "matterTrigger" | "enabled" | "nextRunAt" | "blockedByPolicy"
  >,
  botEnabled: boolean,
  m: M,
) {
  if (task.blockedByPolicy) return task.blockedByPolicy;
  if (!botEnabled) return m(msg("Bot paused"));
  if (!task.enabled) return m(msg("Paused"));
  if (task.schedule.type === "webhook") return null;
  const check = task.matterTrigger?.type === "gmail" || task.matterTrigger?.type === "watch";
  if (!task.nextRunAt)
    return check ? m(msg("No further check scheduled")) : m(msg("No further run scheduled"));
  const date = routineDate(task.nextRunAt);
  return check ? m(msg`Next check · ${{ date }}`) : m(msg`Next run · ${{ date }}`);
}

export function botWatchSummary(
  task: Pick<
    ScheduledTask,
    | "matterWatch"
    | "matterIncident"
    | "matterTrigger"
    | "lastRunAt"
    | "lastRunStatus"
    | "lastRunError"
  >,
  m: M,
) {
  const progress = botWatchProgress(task);
  const incident = task.matterIncident;
  const problems: RoutineProblem[] = [];
  const turn = progress?.turn;
  const failedTurn = progress?.failed ? turn : task.matterWatch?.lastProblem;
  const schedulerFailed = task.lastRunStatus === "failed";
  const turnError =
    schedulerFailed &&
    failedTurn &&
    failedTurn.startedAt === task.lastRunAt &&
    (incident?.kind !== "missed" ||
      Date.parse(failedTurn.startedAt) > Date.parse(incident.occurredAt));
  if (incident?.kind === "missed") {
    problems.push({
      id: [incident.id],
      kind: incident.kind,
      title: m(incidentLabels.missed),
      at: incident.occurredAt,
      detail: schedulerFailed && !turnError ? task.lastRunError : null,
    });
  } else if (incident || progress?.checkFailed) {
    const kind =
      incident?.kind ??
      (task.matterTrigger?.type === "watch"
        ? "page_check_failed"
        : task.matterTrigger?.type === "gmail"
          ? "gmail_check_failed"
          : "check");
    const at = incident
      ? incident.count > 1
        ? incident.observedAt
        : incident.occurredAt
      : (progress?.checkAt ?? null);
    const failed = m(incidentLabels[kind]);
    const label = incident && incident.count > 1 ? `${failed} ×${incident.count}` : failed;
    const range = incident ? formatCheckWindow(incident, routineDate) : undefined;
    problems.push({
      id: incident ? [incident.id] : at ? [at] : null,
      kind,
      title: incident?.recoveredAt ? m(msg("Check recovered")) : label,
      ...(incident?.recoveredAt
        ? { history: [label, range].join(" · ") }
        : range
          ? { window: range }
          : {}),
      at,
      detail: progress?.checkError ?? null,
      recoveredAt: incident?.recoveredAt ?? null,
    });
  }
  if (failedTurn) {
    const retry = progress?.retry;
    const original = m(labels[failedTurn.status]);
    problems.push({
      id: [failedTurn.messageId, failedTurn.startedAt, failedTurn.status],
      kind: "turn",
      title: retry ? m(watchRetryLabels[retry.status]) : original,
      at: retry?.startedAt ?? failedTurn.startedAt,
      ...(retry
        ? { history: [m(originalReply(original)), routineDate(failedTurn.startedAt)].join(" · ") }
        : {}),
      ...(retry?.status === "completed" ? { recoveredAt: retry.startedAt } : {}),
      detail: !retry && turnError ? task.lastRunError : null,
      turn: failedTurn,
    });
  }
  // Older hosts and held dispatches give us a task error but no occurrence time.
  // lastRunAt can still be yesterday’s successful reply.
  if (
    schedulerFailed &&
    !turnError &&
    incident?.kind !== "missed" &&
    (!progress?.checkFailed || (task.lastRunError && task.lastRunError !== progress.checkError))
  ) {
    problems.unshift({
      id: null,
      kind: "scheduler",
      title: m(msg("Run failed")),
      at: null,
      detail: task.lastRunError,
    });
  }
  problems.sort(
    (a, b) => (b.at ? Date.parse(b.at) : Infinity) - (a.at ? Date.parse(a.at) : Infinity),
  );
  const activity = [
    progress?.showCheck &&
      !progress.checkFailed &&
      progress.checkAt &&
      (!incident?.recoveredAt || Date.parse(progress.checkAt) > Date.parse(incident.recoveredAt)) &&
      [
        progress.runAt ? m(msg("Check succeeded")) : m(msg("Checked")),
        routineDate(progress.checkAt),
      ].join(" · "),
    turn && !progress?.failed && [m(labels[turn.status]), routineDate(turn.startedAt)].join(" · "),
    !turn &&
      task.lastRunStatus === "running" &&
      task.lastRunAt &&
      [m(msg("Running")), routineDate(task.lastRunAt)].join(" · "),
  ]
    .filter(Boolean)
    .join("\n");
  const summary = [
    ...problems.map((problem) =>
      [problem.title, routineProblemDate(problem), problem.history, problem.detail]
        .filter(Boolean)
        .join(" · "),
    ),
    activity,
  ]
    .filter(Boolean)
    .join("\n");
  return {
    summary,
    activity,
    problems,
    problem: progress?.problem,
    failed:
      (schedulerFailed && !(turnError && progress?.retry?.status === "completed")) ||
      (!!progress?.failed && progress.retry?.status !== "completed") ||
      !!progress?.checkFailed ||
      !!(incident && !incident.recoveredAt),
  };
}
