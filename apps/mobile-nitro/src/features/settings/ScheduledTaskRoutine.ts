import {
  MATTER_WATCH_MIN_INTERVAL_MS,
  type MatterRoutineEventType,
  type ScheduledTask,
  type ScheduledTaskUpsertSchedule,
} from "@t3tools/contracts";
import * as Equal from "effect/Equal";
import { msg } from "gt-i18n";

import type { MessageResolver } from "../../i18n/messages.ts";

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
