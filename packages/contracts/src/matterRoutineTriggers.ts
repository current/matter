import * as Schema from "effect/Schema";
import { IsoDateTime, ProjectId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { MatterBotGmailAccount } from "./matterBotGmail.ts";

/** Watches poll other people's servers, so they check no more often than this. */
export const MATTER_WATCH_MIN_INTERVAL_MS = 15 * 60_000;
export const MATTER_WATCH_DEFAULT_INTERVAL_MS = 30 * 60_000;

const WatchUrl = TrimmedNonEmptyString.check(
  Schema.isMaxLength(2048),
  Schema.makeFilter((value) => /^https?:\/\/[^\s/]+/i.test(value) || "Expected an http(s) URL."),
);

export const MatterRoutineWatchExtract = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("page") }).annotate({
    description: "The page's visible text.",
  }),
  Schema.Struct({
    kind: Schema.Literal("selector"),
    selector: TrimmedNonEmptyString.check(Schema.isMaxLength(512)),
  }).annotate({ description: "Text of the elements a CSS selector matches." }),
  Schema.Struct({
    kind: Schema.Literal("json"),
    path: TrimmedNonEmptyString.check(Schema.isMaxLength(512)),
  }).annotate({ description: "A value in a JSON response, such as data.items[].price." }),
]);
export type MatterRoutineWatchExtract = typeof MatterRoutineWatchExtract.Type;

/** Runs on an interval schedule, and only when the watched value changed. */
export const MatterRoutineWatchTrigger = Schema.Struct({
  type: Schema.Literal("watch"),
  url: WatchUrl,
  extract: MatterRoutineWatchExtract,
});
export type MatterRoutineWatchTrigger = typeof MatterRoutineWatchTrigger.Type;

/** An interval watch for arrivals in one Gmail account granted to this bot. */
export const MatterRoutineGmailTrigger = Schema.Struct({
  type: Schema.Literal("gmail"),
  email: MatterBotGmailAccount.fields.email,
});
export type MatterRoutineGmailTrigger = typeof MatterRoutineGmailTrigger.Type;

export const MatterRoutineEventType = Schema.Literals([
  "thread.completed",
  "thread.failed",
  "thread.needs_input",
  "bot.message",
  "pull_request.changed",
  "email.received",
]);
export type MatterRoutineEventType = typeof MatterRoutineEventType.Type;

const EmailFilter = TrimmedNonEmptyString.check(Schema.isMaxLength(200));

/** Runs on a webhook schedule that only Matter itself can call. */
export const MatterRoutineEventTrigger = Schema.Struct({
  type: Schema.Literal("event"),
  events: Schema.Array(MatterRoutineEventType).check(Schema.isMinLength(1)),
  /** Only threads in this project. Null: any project. */
  projectId: Schema.NullOr(ProjectId),
  /** email.received: only mail whose From contains this, ignoring case. */
  fromContains: Schema.optional(EmailFilter),
  /** email.received: only mail whose subject contains this, ignoring case. */
  subjectContains: Schema.optional(EmailFilter),
});
export type MatterRoutineEventTrigger = typeof MatterRoutineEventTrigger.Type;

const WebhookOptionFields = {
  type: Schema.Literal("webhook"),
  /** Require `Authorization: Bearer <secret>` as well as the URL token. */
  bearer: Schema.Boolean,
  /** Reject a request whose auth header and body were already accepted in the last day. */
  replayProtection: Schema.Boolean,
  /** Append the request body to a prompt with no placeholders. */
  passPayload: Schema.Boolean,
};

/** Extra checks for a webhook schedule. */
export const MatterRoutineWebhookOptions = Schema.Struct({
  ...WebhookOptionFields,
  hasBearerSecret: Schema.Boolean,
});
export type MatterRoutineWebhookOptions = typeof MatterRoutineWebhookOptions.Type;

export const MatterRoutineTrigger = Schema.Union([
  MatterRoutineWatchTrigger,
  MatterRoutineGmailTrigger,
  MatterRoutineEventTrigger,
  MatterRoutineWebhookOptions,
]);
export type MatterRoutineTrigger = typeof MatterRoutineTrigger.Type;

export const MatterRoutineTriggerInput = Schema.Union([
  MatterRoutineWatchTrigger,
  MatterRoutineGmailTrigger,
  MatterRoutineEventTrigger,
  Schema.Struct({
    ...WebhookOptionFields,
    /** Omitted keeps the stored secret. */
    bearerSecret: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(512))),
  }),
]);
export type MatterRoutineTriggerInput = typeof MatterRoutineTriggerInput.Type;

/** What the last check of a watch saw. */
export const MatterRoutineWatchState = Schema.Struct({
  checkedAt: Schema.NullOr(IsoDateTime),
  changedAt: Schema.NullOr(IsoDateTime),
  /** The start of the stored value, for display. */
  preview: Schema.NullOr(Schema.String),
  failures: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  error: Schema.NullOr(Schema.String),
});
export type MatterRoutineWatchState = typeof MatterRoutineWatchState.Type;
