import { botWatchProgress, formatCheckWindow } from "@t3tools/client-runtime/matter/bot-watch";
import {
  MATTER_WATCH_MIN_INTERVAL_MS,
  type MatterRoutineEventType,
} from "@t3tools/contracts/matterRoutineTriggers";
import type { ScheduledTask, ScheduledTaskUpsertSchedule } from "@t3tools/contracts/scheduledTask";
import * as Equal from "effect/Equal";
import { msg } from "gt-i18n";

import type { MessageResolver } from "../../i18n/messages.ts";

export function savedInputs(task: ScheduledTask | null | undefined) {
  const inputs = task?.matterInputs;
  return inputs && (inputs.invalid || inputs.files.length > 0) ? inputs : null;
}

export function inputLabel(
  inputs: NonNullable<ScheduledTask["matterInputs"]>,
  resolve: MessageResolver,
) {
  return inputs.invalid
    ? resolve(msg("Saved inputs need repair"))
    : resolve(msg`Saved inputs · ${{ count: inputs.files.length }}`);
}

// The server retains the bot, thread, thread mode and trigger when omitted on edit.
export function routineContext(task: ScheduledTask) {
  return {
    projectId: task.projectId,
    modelSelection: task.modelSelection,
    workspaceStrategy: task.workspaceStrategy,
    runtimeMode: task.runtimeMode,
    interactionMode: task.interactionMode,
  };
}

export function routineBindingChanged(opened: ScheduledTask, live: ScheduledTask) {
  if (opened === live) return false;
  if (!Equal.equals(opened.matterInputs, live.matterInputs)) return true;
  if (!opened.botId && !live.botId && !opened.matterTrigger && !live.matterTrigger) return false;
  return (
    opened.botId !== live.botId ||
    opened.threadId !== live.threadId ||
    opened.threadMode !== live.threadMode ||
    opened.enabled !== live.enabled ||
    opened.title !== live.title ||
    opened.prompt !== live.prompt ||
    !Equal.equals(routineContext(opened), routineContext(live)) ||
    !Equal.equals(opened.matterTrigger, live.matterTrigger) ||
    !Equal.equals(opened.schedule, live.schedule)
  );
}

// Nitro leaves matterTrigger out of the edit. The server can keep it only on a compatible schedule.
export function routineScheduleError(
  trigger: ScheduledTask["matterTrigger"],
  schedule: ScheduledTaskUpsertSchedule | null,
) {
  if (!trigger) return null;
  if (trigger.type === "watch" || trigger.type === "gmail") {
    if (schedule && schedule.type !== "interval")
      return msg("Open this routine on desktop or web to fix its trigger.");
    return schedule?.type === "interval" && schedule.everyMs >= MATTER_WATCH_MIN_INTERVAL_MS
      ? null
      : msg("A watch checks at most every 15 minutes.");
  }
  return schedule?.type === "webhook" && (trigger.type === "webhook" || schedule.signature === null)
    ? null
    : msg("Open this routine on desktop or web to fix its trigger.");
}

const EVENT_LABELS: Record<MatterRoutineEventType, string> = {
  "thread.completed": msg("A thread finishes"),
  "thread.failed": msg("A thread fails"),
  "thread.needs_input": msg("A thread needs input"),
  "bot.message": msg("A bot gets a message from another bot"),
  "pull_request.changed": msg("A pull request changes state"),
  "email.received": msg("An email arrives"),
};

export function describeRoutineTrigger(
  { matterTrigger: trigger, schedule }: Pick<ScheduledTask, "matterTrigger" | "schedule">,
  resolve: MessageResolver,
) {
  if (trigger?.type === "event") {
    const [only] = trigger.events;
    return only && trigger.events.length === 1
      ? resolve(EVENT_LABELS[only])
      : resolve(msg`On ${{ count: trigger.events.length }} kinds of events`);
  }
  if (trigger?.type === "watch") {
    const host = URL.parse(trigger.url)?.host;
    if (!host) return resolve(msg("Page Change"));
    return schedule.type === "interval"
      ? resolve(msg`Watches ${{ host }} every ${{ minutes: schedule.everyMs / 60_000 }} min`)
      : resolve(msg`Watches ${{ host }}`);
  }
  if (trigger?.type === "gmail") {
    if (schedule.type !== "interval") return resolve(msg("New Mail in Gmail"));
    const minutes = schedule.everyMs / 60_000;
    return resolve(
      msg`Checks Gmail for new mail every ${{ minutes }} min · ${{ email: trigger.email }}`,
    );
  }
  return null;
}

export function routineTriggerLines(
  trigger: NonNullable<ScheduledTask["matterTrigger"]>,
  resolve: MessageResolver,
  eventProject: string | undefined,
) {
  switch (trigger.type) {
    case "gmail":
      return [
        resolve(msg("New Mail in Gmail")),
        trigger.email,
        trigger.query
          ? `${resolve(msg("Gmail filter"))} · ${trigger.query}`
          : resolve(msg("All new inbox mail")),
      ];
    case "watch":
      return [
        resolve(msg("Page Change")),
        trigger.url,
        trigger.extract.kind === "page"
          ? resolve(msg("Page Text"))
          : trigger.extract.kind === "selector"
            ? `${resolve(msg("Selector"))} · ${trigger.extract.selector}`
            : `${resolve(msg("JSON Path"))} · ${trigger.extract.path}`,
      ];
    case "event": {
      // The project applies only to non-mail events. Mail always belongs to the bot's inbox.
      const lines = trigger.events
        .filter((event) => event !== "email.received")
        .map((event) => resolve(EVENT_LABELS[event]));
      if (lines.length) {
        lines.push(
          trigger.projectId
            ? `${resolve(msg("Project"))} · ${eventProject ?? trigger.projectId}`
            : resolve(msg("All projects")),
        );
      }
      if (trigger.events.includes("email.received")) {
        lines.push(resolve(EVENT_LABELS["email.received"]));
        if (trigger.fromContains)
          lines.push(`${resolve(msg("From Contains"))} · ${trigger.fromContains}`);
        if (trigger.subjectContains)
          lines.push(`${resolve(msg("Subject Contains"))} · ${trigger.subjectContains}`);
      }
      return lines;
    }
    case "webhook":
      return [
        resolve(msg("On webhook")),
        trigger.bearer ? resolve(msg("Require a Bearer Token")) : null,
        trigger.replayProtection ? resolve(msg("Refuse Replays")) : null,
        trigger.passPayload ? resolve(msg("Pass the Payload")) : null,
      ];
  }
}

const turnLabels = {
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

function routineDate(at: string, timeOnly = false) {
  return new Date(at).toLocaleString(
    [],
    timeOnly ? { timeStyle: "short" } : { dateStyle: "medium", timeStyle: "short" },
  );
}

export function routineStatus(task: ScheduledTask, m: MessageResolver) {
  if (!task.botId) return null;
  const check = task.matterTrigger?.type === "watch" || task.matterTrigger?.type === "gmail";
  const date = task.nextRunAt && routineDate(task.nextRunAt);
  const next =
    task.blockedByPolicy ??
    (!task.enabled
      ? m(msg("Paused"))
      : task.schedule.type === "webhook"
        ? null
        : check
          ? date
            ? m(msg`Next check · ${{ date }}`)
            : m(msg("No further check scheduled"))
          : date
            ? m(msg`Next run · ${{ date }}`)
            : m(msg("No further run scheduled")));
  const progress = botWatchProgress(task);
  const incident = task.matterIncident;
  const warnings: string[] = [];
  const history: string[] = [];
  if (incident?.kind === "missed") {
    warnings.push([m(msg("Missed run")), routineDate(incident.occurredAt)].join(" · "));
  } else if (incident || progress?.checkFailed) {
    const at = incident?.occurredAt ?? progress?.checkAt;
    const label =
      incident?.kind === "gmail_check_failed"
        ? m(msg("Gmail check failed"))
        : incident?.kind === "page_check_failed"
          ? m(msg("Page check failed"))
          : m(msg("Check failed"));
    const dates = incident ? formatCheckWindow(incident, routineDate) : at && routineDate(at);
    const failures = incident && incident.count > 1 ? `${label} ×${incident.count}` : label;
    const line = [failures, dates, progress?.checkError].filter(Boolean).join(" · ");
    if (incident?.recoveredAt) {
      history.push(m(msg`Check recovered · ${{ date: routineDate(incident.recoveredAt) }}`), line);
    } else warnings.push(line);
  }

  const turn = progress?.turn;
  const failedTurn = progress?.failed ? turn : progress?.earlier;
  // A held slot or an older host may report failure without a new dispatch date.
  if (
    task.lastRunStatus === "failed" &&
    incident?.kind !== "missed" &&
    failedTurn?.startedAt !== task.lastRunAt &&
    (!progress?.checkFailed || (task.lastRunError && task.lastRunError !== progress.checkError))
  ) {
    warnings.push(m(msg("Run failed")));
  }
  if (failedTurn)
    warnings.push(
      [m(turnLabels[failedTurn.status]), routineDate(failedTurn.startedAt)].join(" · "),
    );
  if (task.lastRunError && task.lastRunError !== progress?.checkError)
    warnings.push(task.lastRunError);
  if (turn && !progress?.failed) {
    history.push([m(turnLabels[turn.status]), routineDate(turn.startedAt)].join(" · "));
  } else if (!turn && task.lastRunStatus === "running") {
    history.push(
      [m(msg("Running")), task.lastRunAt && routineDate(task.lastRunAt)]
        .filter(Boolean)
        .join(" · "),
    );
  }
  if (
    progress?.showCheck &&
    !progress.checkFailed &&
    progress.checkAt &&
    (!incident?.recoveredAt || Date.parse(progress.checkAt) > Date.parse(incident.recoveredAt))
  ) {
    history.push([m(msg("Check succeeded")), routineDate(progress.checkAt)].join(" · "));
  }
  return {
    warning: warnings.join("\n"),
    activity: history.join("\n"),
    next,
    confirmRun:
      warnings.length > 0 ||
      task.lastRunStatus === "running" ||
      turn?.status === "accepted" ||
      turn?.status === "dispatching",
  };
}
