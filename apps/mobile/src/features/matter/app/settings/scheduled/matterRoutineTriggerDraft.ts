import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  isMatterRoutineGmailQuery,
  MATTER_WATCH_DEFAULT_INTERVAL_MS,
  MATTER_WATCH_MIN_INTERVAL_MS,
  type MatterRoutineEventType,
  type MatterRoutineTriggerInput,
} from "@t3tools/contracts/matterRoutineTriggers";
import type { ScheduledTask, ScheduledTaskUpsertSchedule } from "@t3tools/contracts/scheduledTask";
import { msg } from "gt-react-native";

import type { MessageResolver } from "../../../../../i18n/messages";
import {
  parseIntervalMinutes,
  scheduleFromDraft,
  type ScheduleDraft,
} from "../../../../settings/scheduledTaskDraft";

export type MatterTriggerKind = "schedule" | "watch" | "event" | "gmail";
export type MatterWatchExtractKind = "page" | "selector" | "json";

export interface MatterTriggerDraft {
  readonly kind: MatterTriggerKind;
  readonly gmail: string;
  readonly gmailQuery: string | undefined;
  readonly url: string;
  readonly extractKind: MatterWatchExtractKind;
  readonly selector: string;
  readonly jsonPath: string;
  readonly events: ReadonlyArray<MatterRoutineEventType>;
  readonly projectOnly: boolean;
  /** email.received filters; empty matches any mail. */
  readonly emailFrom: string;
  readonly emailSubject: string;
  readonly bearer: boolean;
  /** Write-only: empty keeps the token stored on the server. */
  readonly bearerSecret: string;
  readonly replayProtection: boolean;
  readonly passPayload: boolean;
}

export const MATTER_EVENT_TYPES: ReadonlyArray<MatterRoutineEventType> = [
  "thread.completed",
  "thread.failed",
  "thread.needs_input",
  "bot.message",
  "pull_request.changed",
  "email.received",
];

const MATTER_WATCH_MIN_MINUTES = MATTER_WATCH_MIN_INTERVAL_MS / 60_000;

export function matterTriggerDraft(
  task: Pick<ScheduledTask, "matterTrigger"> | null,
): MatterTriggerDraft {
  const trigger = task?.matterTrigger;
  return {
    kind: trigger && trigger.type !== "webhook" ? trigger.type : "schedule",
    gmail: trigger?.type === "gmail" ? trigger.email : "",
    gmailQuery: trigger?.type === "gmail" ? trigger.query : undefined,
    url: trigger?.type === "watch" ? trigger.url : "",
    extractKind: trigger?.type === "watch" ? trigger.extract.kind : "page",
    selector:
      trigger?.type === "watch" && trigger.extract.kind === "selector"
        ? trigger.extract.selector
        : "",
    jsonPath:
      trigger?.type === "watch" && trigger.extract.kind === "json" ? trigger.extract.path : "",
    events: trigger?.type === "event" ? [...trigger.events] : [],
    projectOnly: trigger?.type === "event" ? trigger.projectId !== null : false,
    emailFrom: (trigger?.type === "event" && trigger.fromContains) || "",
    emailSubject: (trigger?.type === "event" && trigger.subjectContains) || "",
    bearer: trigger?.type === "webhook" ? trigger.bearer : false,
    bearerSecret: "",
    replayProtection: trigger?.type === "webhook" ? trigger.replayProtection : true,
    passPayload: trigger?.type === "webhook" ? trigger.passPayload : true,
  };
}

/** Whether two drafts would save the same trigger. */
export function sameMatterTriggerDraft(a: MatterTriggerDraft, b: MatterTriggerDraft): boolean {
  const signature = (draft: MatterTriggerDraft) =>
    JSON.stringify({ ...draft, events: [...draft.events].sort() });
  return signature(a) === signature(b);
}

type RoutineBinding = Pick<ScheduledTask, "botId" | "matterTrigger"> &
  Partial<Pick<ScheduledTask, "threadId" | "projectId">>;

/** A stale save must neither clear a new Gmail watch nor send the old account to a different bot. */
export function gmailBindingChanged(opened: RoutineBinding, live: RoutineBinding): boolean {
  const before = opened.matterTrigger;
  const after = live.matterTrigger;
  if (before?.type !== "gmail" && after?.type !== "gmail") return false;
  return (
    before?.type !== "gmail" ||
    after?.type !== "gmail" ||
    before.email !== after.email ||
    before.query !== after.query ||
    opened.projectId !== live.projectId ||
    opened.threadId !== live.threadId ||
    opened.botId !== live.botId
  );
}

export function validWatchInterval(value: string): boolean {
  const minutes = parseIntervalMinutes(value);
  return minutes >= MATTER_WATCH_MIN_MINUTES && Number.isSafeInteger(Math.round(minutes * 60_000));
}

/** Interval minutes a watch starts with, or keeps when already slow enough. */
export function watchIntervalMinutes(current: string): string {
  return validWatchInterval(current) ? current : String(MATTER_WATCH_DEFAULT_INTERVAL_MS / 60_000);
}

/** The watch field that keeps the trigger from saving, first one first, or null. */
export function matterWatchErrorField(
  draft: MatterTriggerDraft,
  intervalMinutes: string,
): "url" | "selector" | "jsonPath" | "interval" | null {
  if (!/^https?:\/\/[^\s/]+/i.test(draft.url.trim())) return "url";
  if (draft.extractKind === "selector" && !draft.selector.trim()) return "selector";
  if (draft.extractKind === "json" && !draft.jsonPath.trim()) return "jsonPath";
  if (!validWatchInterval(intervalMinutes)) return "interval";
  return null;
}

/** Why the trigger can't save yet, as a message to resolve, or null. */
export function matterTriggerError(
  draft: MatterTriggerDraft,
  scheduleMode: string,
  intervalMinutes: string,
  hasStoredBearer: boolean,
) {
  if (
    draft.kind === "gmail" &&
    draft.gmailQuery &&
    !isMatterRoutineGmailQuery(draft.gmailQuery.trim())
  )
    return msg`Enter up to 256 characters using keywords or filters like from:example.com.`;
  if (
    draft.kind === "gmail" &&
    (scheduleMode !== "interval" || !validWatchInterval(intervalMinutes))
  )
    return msg("Gmail checks must be at least 15 minutes apart.");
  if (draft.kind === "watch") {
    const field = matterWatchErrorField(draft, intervalMinutes);
    if (field === "url") return msg("Enter the http or https address to watch.");
    if (field === "selector") return msg("Enter a CSS selector, such as .price.");
    if (field === "jsonPath") return msg("Enter a JSON path, such as data.items[].price.");
    if (field === "interval") return msg("A watch checks at most every 15 minutes.");
  }
  if (draft.kind === "event" && draft.events.length === 0) return msg("Pick at least one event.");
  if (
    draft.kind === "schedule" &&
    scheduleMode === "webhook" &&
    draft.bearer &&
    !draft.bearerSecret.trim() &&
    !hasStoredBearer
  )
    return msg("Enter the bearer token senders will use.");
  return null;
}

/** The trigger a save sends; null clears one, as on a plain schedule. */
export function matterTriggerFromDraft(
  draft: MatterTriggerDraft,
  scheduleMode: string,
  projectId: ProjectId,
): MatterRoutineTriggerInput | null {
  if (draft.kind === "gmail") {
    const query = draft.gmailQuery?.trim();
    return { type: "gmail", email: draft.gmail, ...(query !== undefined ? { query } : {}) };
  }
  if (draft.kind === "watch") {
    return {
      type: "watch",
      url: draft.url.trim(),
      extract:
        draft.extractKind === "selector"
          ? { kind: "selector", selector: draft.selector.trim() }
          : draft.extractKind === "json"
            ? { kind: "json", path: draft.jsonPath.trim() }
            : { kind: "page" },
    };
  }
  if (draft.kind === "event") {
    const email = draft.events.includes("email.received");
    const from = email ? draft.emailFrom.trim() : "";
    const subject = email ? draft.emailSubject.trim() : "";
    const onlyEmail = draft.events.every((type) => type === "email.received");
    return {
      type: "event",
      events: MATTER_EVENT_TYPES.filter((type) => draft.events.includes(type)),
      projectId: draft.projectOnly && !onlyEmail ? projectId : null,
      ...(from ? { fromContains: from } : {}),
      ...(subject ? { subjectContains: subject } : {}),
    };
  }
  if (scheduleMode !== "webhook") return null;
  const secret = draft.bearerSecret.trim();
  return {
    type: "webhook",
    bearer: draft.bearer,
    replayProtection: draft.replayProtection,
    passPayload: draft.passPayload,
    ...(draft.bearer && secret ? { bearerSecret: secret } : {}),
  };
}

/**
 * The schedule a save sends. A webhook keeps the signature the task has now. A routine that
 * becomes an event is sent with no signature, filters or dedupe keys, all spelled out: the server
 * refuses an event with a signature and keeps the stored filters and keys when none are sent.
 */
export function routineScheduleToSave(
  kind: MatterTriggerKind,
  schedule: ScheduleDraft,
  live: Pick<ScheduledTask, "schedule" | "matterTrigger"> | undefined,
): ScheduledTaskUpsertSchedule | null {
  const becomesEvent = kind === "event" && live?.matterTrigger?.type !== "event";
  const parsed = scheduleFromDraft(
    schedule.mode === "webhook" && live?.schedule.type === "webhook" && !becomesEvent
      ? { ...schedule, signature: live.schedule.signature }
      : schedule,
  );
  return becomesEvent && parsed?.type === "webhook"
    ? { ...parsed, signature: null, filters: [], dedupe: {} }
    : parsed;
}

export const EVENT_LABELS: Record<MatterRoutineEventType, string> = {
  "thread.completed": msg("A chat finishes"),
  "thread.failed": msg("A chat fails"),
  "thread.needs_input": msg("A chat needs input"),
  "bot.message": msg("A bot gets a message from another bot"),
  "pull_request.changed": msg("A pull request changes state"),
  "email.received": msg("An email arrives"),
};

function hostOf(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** A routine's one-line summary, or null for a plain schedule. */
export function describeMatterTrigger(
  task: ScheduledTask,
  resolve: MessageResolver,
): string | null {
  const trigger = task.matterTrigger;
  if (trigger?.type === "gmail" && task.schedule.type === "interval") {
    const minutes = Math.round(task.schedule.everyMs / 60_000);
    const summary = resolve(
      msg`Checks Gmail for new mail every ${{ minutes }} min · ${{ email: trigger.email }}`,
    );
    return trigger.query ? summary + " · " + trigger.query : summary;
  }
  if (trigger?.type === "watch") {
    const host = hostOf(trigger.url);
    return task.schedule.type === "interval"
      ? resolve(
          msg`Watches ${{ host }} every ${{ minutes: Math.round(task.schedule.everyMs / 60_000) }} min`,
        )
      : resolve(msg`Watches ${{ host }}`);
  }
  if (trigger?.type === "event") {
    const [only] = trigger.events;
    return trigger.events.length === 1 && only
      ? resolve(EVENT_LABELS[only])
      : resolve(msg`On ${{ count: trigger.events.length }} kinds of events`);
  }
  return null;
}
