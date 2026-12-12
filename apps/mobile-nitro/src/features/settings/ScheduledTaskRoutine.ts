import {
  MATTER_WATCH_MIN_INTERVAL_MS,
  type MatterRoutineEventType,
  type ScheduledTask,
  type ScheduledTaskUpsertSchedule,
} from "@t3tools/contracts";
import * as Equal from "effect/Equal";
import { msg } from "gt-i18n";

import type { MessageResolver } from "../../i18n/messages.ts";

type Routine = Pick<
  ScheduledTask,
  "botId" | "threadId" | "projectId" | "matterTrigger" | "schedule"
>;

export function routineBindingChanged(opened: Routine, live: Routine) {
  if (!opened.botId && !live.botId && !opened.matterTrigger && !live.matterTrigger) return false;
  return (
    opened.botId !== live.botId ||
    opened.projectId !== live.projectId ||
    opened.threadId !== live.threadId ||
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
        trigger.query || resolve(msg("All new inbox mail")),
      ];
    case "watch":
      return [
        trigger.url,
        trigger.extract.kind === "page"
          ? resolve(msg("Page Text"))
          : trigger.extract.kind === "selector"
            ? `${resolve(msg("Selector"))} · ${trigger.extract.selector}`
            : `${resolve(msg("JSON Path"))} · ${trigger.extract.path}`,
      ];
    case "event":
      return [
        ...trigger.events.map((event) => resolve(EVENT_LABELS[event])),
        trigger.events.some((event) => event !== "email.received")
          ? (eventProject ?? trigger.projectId ?? resolve(msg("All projects")))
          : null,
        trigger.fromContains && `${resolve(msg("From Contains"))} · ${trigger.fromContains}`,
        trigger.subjectContains &&
          `${resolve(msg("Subject Contains"))} · ${trigger.subjectContains}`,
      ];
    case "webhook":
      return [
        resolve(msg("On webhook")),
        trigger.bearer ? resolve(msg("Require a Bearer Token")) : null,
        trigger.replayProtection ? resolve(msg("Refuse Replays")) : null,
        trigger.passPayload ? resolve(msg("Pass the Payload")) : null,
      ];
  }
}
