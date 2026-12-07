import {
  MATTER_WATCH_DEFAULT_INTERVAL_MS,
  MATTER_WATCH_MIN_INTERVAL_MS,
  type MatterRoutineEventType,
  type MatterRoutineTriggerInput,
  type ProjectId,
  type ScheduledTask,
} from "@t3tools/contracts";
import { msg } from "gt-react-native";

/** How a bot routine starts: its schedule, a watched page or a Matter event (as on the Mac). */
export type MatterTriggerKind = "schedule" | "watch" | "event";
export type MatterWatchExtractKind = "page" | "selector" | "json";

export interface MatterTriggerDraft {
  readonly kind: MatterTriggerKind;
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

export const MATTER_WATCH_MIN_MINUTES = MATTER_WATCH_MIN_INTERVAL_MS / 60_000;

export function matterTriggerDraft(task: ScheduledTask | null): MatterTriggerDraft {
  const trigger = task?.matterTrigger;
  return {
    kind: trigger?.type === "watch" ? "watch" : trigger?.type === "event" ? "event" : "schedule",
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

/** Interval minutes a watch starts with, or keeps when already slow enough. */
export function watchIntervalMinutes(current: string): string {
  const minutes = Number(current);
  return Number.isFinite(minutes) && minutes >= MATTER_WATCH_MIN_MINUTES
    ? current
    : String(MATTER_WATCH_DEFAULT_INTERVAL_MS / 60_000);
}

/** Why the trigger can't save yet, as a message to resolve, or null. */
export function matterTriggerError(
  draft: MatterTriggerDraft,
  scheduleMode: string,
  intervalMinutes: string,
  hasStoredBearer: boolean,
) {
  if (draft.kind === "watch") {
    if (!/^https?:\/\/[^\s/]+/i.test(draft.url.trim()))
      return msg("Enter the http or https address to watch.");
    if (draft.extractKind === "selector" && !draft.selector.trim())
      return msg("Enter a CSS selector, such as .price.");
    if (draft.extractKind === "json" && !draft.jsonPath.trim())
      return msg("Enter a JSON path, such as data.items[].price.");
    if (!(Number(intervalMinutes) >= MATTER_WATCH_MIN_MINUTES))
      return msg("A watch checks at most every 15 minutes.");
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
