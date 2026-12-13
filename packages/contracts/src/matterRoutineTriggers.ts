import * as Schema from "effect/Schema";
import {
  EnvironmentId,
  IsoDateTime,
  ScheduledTaskId,
  MessageId,
  ProjectId,
  RunId,
  ThreadId,
  TrimmedNonEmptyString,
  TrimmedString,
} from "./baseSchemas.ts";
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

// A top-level OR could bypass the inbox and time constraints. Only a complete
// brace group may express alternatives, and every term must be positive.
const gmailTerm =
  /^(?:(?:from|to|cc|subject):)?[\p{L}\p{N}][\p{L}\p{N}\p{M}._+-]*(?:@[\p{L}\p{N}][\p{L}\p{N}.-]*)?$/iu;
export const MatterRoutineGmailQuery = Schema.String.check(
  Schema.makeFilter((value) => !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value)),
)
  .pipe(Schema.decodeTo(TrimmedString))
  .check(
    Schema.isMaxLength(256),
    Schema.makeFilter((query) => {
      if (!query) return true;
      const group = query.startsWith("{") && query.endsWith("}");
      const terms = (group ? query.slice(1, -1).trim() : query).split(/ +/);
      return (
        (!group || terms.length > 1) &&
        terms.every((term) => gmailTerm.test(term) && !/^(?:or|and|around|not)$/i.test(term))
      );
    }),
  );

export const isMatterRoutineGmailQuery = Schema.is(MatterRoutineGmailQuery);

/** An interval watch for arrivals in one Gmail account granted to this bot. */
export const MatterRoutineGmailTrigger = Schema.Struct({
  type: Schema.Literal("gmail"),
  email: MatterBotGmailAccount.fields.email,
  query: Schema.optionalKey(MatterRoutineGmailQuery),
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

/** Scheduler evidence independent of any chat turn. */
export const MatterRoutineIncident = Schema.Struct({
  id: TrimmedNonEmptyString,
  kind: Schema.Literals(["missed", "page_check_failed", "gmail_check_failed"]),
  /** Scheduled slot or first failed check in a consecutive series. */
  occurredAt: IsoDateTime,
  /** When the miss was noticed or the most recent check failed. */
  observedAt: IsoDateTime,
  count: Schema.Int.check(Schema.isGreaterThan(0)),
  /** Only a successful check of the same source can close a check failure. */
  recoveredAt: Schema.NullOr(IsoDateTime),
});
export type MatterRoutineIncident = typeof MatterRoutineIncident.Type;

const WatchTurn = Schema.Struct({
  startedAt: IsoDateTime,
  threadId: ThreadId,
  messageId: MessageId,
  runId: Schema.NullOr(RunId),
  status: Schema.Literals([
    "dispatching",
    "dispatch_failed",
    "accepted",
    "completed",
    "failed",
    "interrupted",
    "cancelled",
    "rolled_back",
    "stale",
  ]),
});

const RetrySource = {
  environmentId: EnvironmentId,
  botId: TrimmedNonEmptyString,
  taskId: ScheduledTaskId,
  messageId: MessageId,
};
const ReviewKey = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));
export const MatterRoutineRetryRequest = Schema.Union([
  Schema.Struct({ ...RetrySource, action: Schema.Literal("review") }),
  Schema.Struct({ ...RetrySource, action: Schema.Literal("retry"), reviewKey: ReviewKey }),
]);
export type MatterRoutineRetryRequest = typeof MatterRoutineRetryRequest.Type;

export const MatterRoutineRetryResponse = Schema.Union([
  Schema.Struct({
    ...RetrySource,
    status: Schema.Literal("ready"),
    text: Schema.String,
    reviewKey: ReviewKey,
  }),
  Schema.Struct({ ...RetrySource, status: Schema.Literal("unavailable") }),
  Schema.Struct({ ...RetrySource, status: Schema.Literal("recorded"), turn: WatchTurn }),
]);
export type MatterRoutineRetryResponse = typeof MatterRoutineRetryResponse.Type;

/** Bot routine turn evidence and, for page or Gmail watches, the last check.
 * Other routines have null check fields and zero check failures. */
export const MatterRoutineWatchState = Schema.Struct({
  /** A later dispatch or quiet check must not hide a previous problem. */
  lastTurn: Schema.optionalKey(WatchTurn),
  lastProblem: Schema.optionalKey(WatchTurn),
  /** The host can review this observation. A recorded retry consumes its one attempt. */
  retry: Schema.optionalKey(
    Schema.Struct({ sourceMessageId: MessageId, turn: Schema.optionalKey(WatchTurn) }),
  ),
  checkedAt: Schema.NullOr(IsoDateTime),
  changedAt: Schema.NullOr(IsoDateTime),
  /** The start of the stored value, for display. */
  preview: Schema.NullOr(Schema.String),
  failures: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  error: Schema.NullOr(Schema.String),
});
export type MatterRoutineWatchState = typeof MatterRoutineWatchState.Type;
