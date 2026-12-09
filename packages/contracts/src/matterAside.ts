import * as Schema from "effect/Schema";

import { NonNegativeInt, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { OrchestrationV2TurnItem } from "./orchestrationV2.ts";

/**
 * Matter's Aside add-on: Aside browser chats shown and driven from Matter. Writes go through the
 * `aside` CLI; transcripts are read from Aside's own event log, read-only. Nothing is stored here.
 */

export const ASIDE_ADDON_ID = "aside";
export const ASIDE_THREAD_ID_PREFIX = "aside:";

/** Aside's own session statuses, plus `unknown` for one this build has not seen. */
export const AsideSessionStatus = Schema.Literals([
  "idle",
  "running",
  "errored",
  "interrupted",
  "unknown",
]);
export type AsideSessionStatus = typeof AsideSessionStatus.Type;

export const AsideSessionModel = Schema.Struct({
  provider: Schema.String,
  modelId: Schema.String,
  thinkingLevel: Schema.NullOr(Schema.String),
});
export type AsideSessionModel = typeof AsideSessionModel.Type;

export const AsideSession = Schema.Struct({
  id: TrimmedNonEmptyString,
  title: Schema.String,
  status: AsideSessionStatus,
  /** Derived from the event log: running while a turn has started and not ended; needs_input while an ask_user_question waits. */
  activity: Schema.Literals(["running", "idle", "needs_input", "failed"]),
  model: Schema.NullOr(AsideSessionModel),
  /** Where the chat started in Aside (`sidepanel`, `new-tab`, `tasks-page`, `cli`, …). */
  source: Schema.NullOr(Schema.String),
  /** True when Matter started it (CLI `--agent other` with a Matter title, or tracked locally). */
  startedInMatter: Schema.Boolean,
  /** false for CLI runs kept off Aside's chat list. */
  onAsideChatList: Schema.Boolean,
  createdAt: Schema.String,
  updatedAt: Schema.String,
  readAt: Schema.NullOr(Schema.String),
});
export type AsideSession = typeof AsideSession.Type;

export const AsideStatusResponse = Schema.Struct({
  enabled: Schema.Boolean,
  /** The `aside` CLI was found and answered. */
  cliAvailable: Schema.Boolean,
  cliVersion: Schema.NullOr(Schema.String),
  /** Aside's local event log could be opened read-only. */
  transcriptsAvailable: Schema.Boolean,
  /** `aside settings save-sessions`: whether runs Matter starts show in Aside's chat list. */
  saveSessions: Schema.NullOr(Schema.Boolean),
  problem: Schema.NullOr(Schema.String),
});
export type AsideStatusResponse = typeof AsideStatusResponse.Type;

export const AsideSessionsResponse = Schema.Struct({
  /** Newest activity first. Archived and subagent sessions are left out. */
  sessions: Schema.Array(AsideSession),
});
export type AsideSessionsResponse = typeof AsideSessionsResponse.Type;

/** An `ask_user_question` the agent is waiting on. */
export const AsidePendingQuestion = Schema.Struct({
  toolCallId: Schema.String,
  questions: Schema.Array(
    Schema.Struct({
      header: Schema.NullOr(Schema.String),
      question: Schema.String,
      options: Schema.Array(
        Schema.Struct({ label: Schema.String, description: Schema.NullOr(Schema.String) }),
      ),
    }),
  ),
});
export type AsidePendingQuestion = typeof AsidePendingQuestion.Type;

/**
 * A chat's transcript as Matter turn items, so it renders through the same timeline as a local
 * thread. Items carry `threadId` `aside:<sessionId>` and no node or provider ids. Items of finished
 * turns carry a synthetic `runId` (`aside:<sessionId>:run:<n>`) so the timeline folds them; the
 * open turn's items have none, which the timeline reads as the live response (as Claude Cloud's).
 */
export const AsideTranscriptResponse = Schema.Struct({
  session: AsideSession,
  /** Aside's last event sequence number. Pass back as `sinceRev`; an unchanged rev answers `unchanged: true` with no items. */
  rev: NonNegativeInt,
  unchanged: Schema.Boolean,
  turnItems: Schema.Array(OrchestrationV2TurnItem),
  pendingQuestion: Schema.NullOr(AsidePendingQuestion),
  /** ISO time the running turn started, for the working timer. */
  workStartedAt: Schema.NullOr(Schema.String),
});
export type AsideTranscriptResponse = typeof AsideTranscriptResponse.Type;

export const AsideEffort = Schema.Literals([
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "ultrabrowse",
]);
export type AsideEffort = typeof AsideEffort.Type;

export const AsideLaunchRequest = Schema.Struct({
  prompt: TrimmedNonEmptyString,
  effort: Schema.optionalKey(AsideEffort),
  /** `provider/model` or a model id, as `aside --model` takes it. Omitted: Aside's default. */
  model: Schema.optionalKey(TrimmedNonEmptyString),
  incognito: Schema.optionalKey(Schema.Boolean),
});
export type AsideLaunchRequest = typeof AsideLaunchRequest.Type;

export const AsideLaunchResponse = Schema.Struct({ sessionId: TrimmedNonEmptyString });
export type AsideLaunchResponse = typeof AsideLaunchResponse.Type;

/**
 * A message to an existing chat. `resume` starts a new turn on an idle chat; `steer` interrupts
 * the running turn; `queue` runs after the current step. While a `pendingQuestion` waits, the
 * server sends it as a steer whatever the mode: the CLI has no way to answer the question itself.
 * Answered `{ ok: true }`, as is the action route.
 */
export const AsideSendRequest = Schema.Struct({
  sessionId: TrimmedNonEmptyString,
  prompt: TrimmedNonEmptyString,
  mode: Schema.Literals(["resume", "steer", "queue"]),
});
export type AsideSendRequest = typeof AsideSendRequest.Type;

export const AsideSessionActionRequest = Schema.Struct({
  sessionId: TrimmedNonEmptyString,
  action: Schema.Literals(["stop", "archive"]),
});
export type AsideSessionActionRequest = typeof AsideSessionActionRequest.Type;

/** Answered with the fresh `AsideStatusResponse`. */
export const AsideSettingsPatch = Schema.Struct({ saveSessions: Schema.Boolean });
export type AsideSettingsPatch = typeof AsideSettingsPatch.Type;

export const AsideErrorCode = Schema.Literals([
  "addon_disabled",
  "cli_missing",
  "cli_failed",
  "transcripts_unavailable",
  "not_found",
  "invalid_request",
]);
export type AsideErrorCode = typeof AsideErrorCode.Type;

/** Every route answers errors as `{ error: AsideErrorCode, detail: string }`. */
export const ASIDE_HTTP_ROUTES = {
  status: "GET /api/mattr/aside/status",
  settings: "POST /api/mattr/aside/settings",
  sessions: "GET /api/mattr/aside/sessions",
  transcript: "GET /api/mattr/aside/sessions/:id/transcript?sinceRev=<rev>",
  launch: "POST /api/mattr/aside/launch",
  send: "POST /api/mattr/aside/send",
  action: "POST /api/mattr/aside/action",
} as const;
