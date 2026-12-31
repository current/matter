import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  isMatterRoutineGmailQuery,
  MATTER_WATCH_DEFAULT_INTERVAL_MS,
  MATTER_WATCH_MIN_INTERVAL_MS,
  type MatterRoutineEventType,
  type MatterRoutineTriggerInput,
} from "@t3tools/contracts/matterRoutineTriggers";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import { msg, type Msg } from "gt-react";

/** How a bot routine starts: the upstream schedule, a watched page or a Matter event. */
export type MatterTriggerKind = "schedule" | "watch" | "event" | "gmail";

export type BotRoutineStarter = {
  readonly title: string;
  readonly prompt: string;
} & (
  | { readonly trigger: "morning" | "blockers" | "crew" }
  | { readonly trigger: "gmail"; readonly email: string }
);
export type MatterWatchExtractKind = "page" | "selector" | "json";

export interface MatterTriggerDraft {
  readonly kind: MatterTriggerKind;
  readonly gmail: string;
  readonly gmailQuery: string | undefined;
  readonly url: string;
  readonly extractKind: MatterWatchExtractKind;
  readonly selector: string;
  readonly jsonPath: string;
  readonly events: ReadonlySet<MatterRoutineEventType>;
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

export const MATTER_EVENT_LABELS: ReadonlyArray<{
  readonly type: MatterRoutineEventType;
  readonly label: string | Msg;
  readonly hint: string | Msg;
}> = [
  {
    type: "thread.completed",
    label: msg`A thread finishes`,
    hint: msg`Any chat's turn completes.`,
  },
  { type: "thread.failed", label: msg`A thread fails`, hint: msg`A chat's turn errors out.` },
  {
    type: "thread.needs_input",
    label: msg`A thread needs input`,
    hint: msg`A chat waits on an approval or a question.`,
  },
  {
    type: "bot.message",
    label: msg`A bot gets a message from another bot`,
    hint: msg`Bots talking to each other.`,
  },
  {
    type: "pull_request.changed",
    label: msg`A pull request changes state`,
    hint: msg`Checks, review, draft or merge state of a pull request a chat tracks.`,
  },
  {
    type: "email.received",
    label: msg`An email arrives`,
    hint: msg`Mail to this bot's own inbox.`,
  },
];

export function matterTriggerDraft(task: ScheduledTask | null): MatterTriggerDraft {
  const trigger = task?.matterTrigger;
  return {
    gmail: trigger?.type === "gmail" ? trigger.email : "",
    gmailQuery: trigger?.type === "gmail" ? trigger.query : undefined,
    kind:
      trigger?.type === "gmail"
        ? "gmail"
        : trigger?.type === "watch"
          ? "watch"
          : trigger?.type === "event"
            ? "event"
            : "schedule",
    url: trigger?.type === "watch" ? trigger.url : "",
    extractKind: trigger?.type === "watch" ? trigger.extract.kind : "page",
    selector:
      trigger?.type === "watch" && trigger.extract.kind === "selector"
        ? trigger.extract.selector
        : "",
    jsonPath:
      trigger?.type === "watch" && trigger.extract.kind === "json" ? trigger.extract.path : "",
    // A new event routine starts with nothing picked, so it never fires on an event nobody chose.
    events: new Set(trigger?.type === "event" ? trigger.events : []),
    projectOnly: trigger?.type === "event" ? trigger.projectId !== null : false,
    emailFrom: (trigger?.type === "event" && trigger.fromContains) || "",
    emailSubject: (trigger?.type === "event" && trigger.subjectContains) || "",
    bearer: trigger?.type === "webhook" ? trigger.bearer : false,
    bearerSecret: "",
    replayProtection: trigger?.type === "webhook" ? trigger.replayProtection : true,
    passPayload: trigger?.type === "webhook" ? trigger.passPayload : true,
  };
}

/** Interval minutes a watch starts with, or keeps when already slow enough. */
export function watchIntervalMinutes(current: string): string {
  const minutes = Number(current);
  const min = MATTER_WATCH_MIN_INTERVAL_MS / 60_000;
  return Number.isFinite(minutes) && minutes >= min
    ? current
    : String(MATTER_WATCH_DEFAULT_INTERVAL_MS / 60_000);
}

/** Why the trigger cannot save yet, or null. */
export function matterTriggerError(
  draft: MatterTriggerDraft,
  intervalMinutes: string,
  hasStoredBearer: boolean,
): string | Msg | null {
  if (
    draft.kind === "gmail" &&
    draft.gmailQuery &&
    !isMatterRoutineGmailQuery(draft.gmailQuery.trim())
  )
    return msg`Enter up to 256 characters using keywords or filters like from:example.com.`;
  if (draft.kind === "gmail" && !(Number(intervalMinutes) >= MATTER_WATCH_MIN_INTERVAL_MS / 60_000))
    return msg`A watch checks at most every 15 minutes.`;
  if (draft.kind === "watch") {
    if (!/^https?:\/\/[^\s/]+/i.test(draft.url.trim()))
      return msg`Enter the http or https address to watch.`;
    if (draft.extractKind === "selector" && !draft.selector.trim())
      return msg`Enter a CSS selector, such as .price.`;
    if (draft.extractKind === "json" && !draft.jsonPath.trim())
      return msg`Enter a JSON path, such as data.items[].price.`;
    if (!(Number(intervalMinutes) >= MATTER_WATCH_MIN_INTERVAL_MS / 60_000))
      return msg`A watch checks at most every 15 minutes.`;
  }
  if (draft.kind === "event" && draft.events.size === 0) return msg`Pick at least one event.`;
  if (draft.kind === "schedule" && draft.bearer && !draft.bearerSecret.trim() && !hasStoredBearer)
    return msg`Enter the bearer token senders will use.`;
  return null;
}

/** The trigger a save sends; null clears one, as on a plain schedule. */
export function matterTriggerFromDraft(
  draft: MatterTriggerDraft,
  scheduleType: string,
  botProjectId: ProjectId,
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
    const email = draft.events.has("email.received");
    const from = email ? draft.emailFrom.trim() : "";
    const subject = email ? draft.emailSubject.trim() : "";
    return {
      type: "event",
      events: [...draft.events],
      projectId: draft.projectOnly ? botProjectId : null,
      ...(from ? { fromContains: from } : {}),
      ...(subject ? { subjectContains: subject } : {}),
    };
  }
  if (scheduleType !== "webhook") return null;
  const secret = draft.bearerSecret.trim();
  return {
    type: "webhook",
    bearer: draft.bearer,
    replayProtection: draft.replayProtection,
    passPayload: draft.passPayload,
    ...(draft.bearer && secret ? { bearerSecret: secret } : {}),
  };
}
