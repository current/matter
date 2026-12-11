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
  /** The chat a subagent works for; null for a top-level chat. */
  parentId: Schema.NullOr(Schema.String),
  title: Schema.String,
  status: AsideSessionStatus,
  /** Derived from the event log: running while a turn has started and not ended; needs_input while an ask_user_question waits. */
  activity: Schema.Literals(["running", "idle", "needs_input", "failed"]),
  model: Schema.NullOr(AsideSessionModel),
  /** Where the chat started in Aside (`sidepanel`, `new-tab`, `tasks-page`, `cli`, `subagent`, …). */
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

/** A subagent of the chat, from its own session and event log. */
export const AsideChild = Schema.Struct({
  id: TrimmedNonEmptyString,
  title: Schema.String,
  status: AsideSessionStatus,
  activity: Schema.Literals(["running", "idle", "needs_input", "failed"]),
  model: Schema.NullOr(AsideSessionModel),
  startedAt: Schema.String,
  /** When it last stopped working; null while it runs. */
  finishedAt: Schema.NullOr(Schema.String),
});
export type AsideChild = typeof AsideChild.Type;

/**
 * An image a tool result showed in Aside (a screenshot, a displayed page, an image file read).
 * `path` is the authenticated media route for it; fetch it with the environment's credentials.
 */
export const AsideTranscriptImage = Schema.Struct({
  /** The turn item (a tool row) the image belongs to. */
  itemId: Schema.String,
  path: Schema.String,
  mimeType: Schema.String,
});
export type AsideTranscriptImage = typeof AsideTranscriptImage.Type;

/**
 * A chat's transcript as Matter turn items, so it renders through the same timeline as a local
 * thread. Items carry `threadId` `aside:<sessionId>` and no node or provider ids. Items of finished
 * turns carry a synthetic `runId` (`aside:<sessionId>:run:<n>`) so the timeline folds them; the
 * open turn's items have none, which the timeline reads as the live response (as Claude Cloud's).
 */
export const AsideTranscriptResponse = Schema.Struct({
  session: AsideSession,
  /**
   * A revision of the chat and its subagents (the sum of their event sequence numbers). Pass back
   * as `sinceRev`; an unchanged rev answers `unchanged: true` with no items, children or images.
   */
  rev: NonNegativeInt,
  unchanged: Schema.Boolean,
  turnItems: Schema.Array(OrchestrationV2TurnItem),
  pendingQuestion: Schema.NullOr(AsidePendingQuestion),
  /** ISO time the running turn started, for the working timer. */
  workStartedAt: Schema.NullOr(Schema.String),
  /** The chat's subagents (each opens by its id through this same route). Empty when unchanged. */
  children: Schema.optionalKey(Schema.Array(AsideChild)),
  /** Images of tool rows, in transcript order. Empty when unchanged. */
  images: Schema.optionalKey(Schema.Array(AsideTranscriptImage)),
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

export const AsideSpeed = Schema.Literals(["default", "fast", "ultrafast"]);
export type AsideSpeed = typeof AsideSpeed.Type;

/** Aside's Guard (asks before touching other folders) or Full access. */
export const AsidePermission = Schema.Literals(["guard", "full-access"]);
export type AsidePermission = typeof AsidePermission.Type;

export const AsideLaunchRequest = Schema.Struct({
  prompt: TrimmedNonEmptyString,
  effort: Schema.optionalKey(AsideEffort),
  /** `provider/model` or a model id, as `aside --model` takes it. Omitted: Aside's default. */
  model: Schema.optionalKey(TrimmedNonEmptyString),
  speed: Schema.optionalKey(AsideSpeed),
  permission: Schema.optionalKey(AsidePermission),
  incognito: Schema.optionalKey(Schema.Boolean),
  /** A browser profile id from the options route. Omitted: Aside's default profile. */
  profile: Schema.optionalKey(TrimmedNonEmptyString),
});
export type AsideLaunchRequest = typeof AsideLaunchRequest.Type;

export const AsideLaunchResponse = Schema.Struct({
  sessionId: TrimmedNonEmptyString,
  /** The newly saved row, so a stale list cannot hide it. Older hosts return only its id. */
  session: Schema.optionalKey(AsideSession),
});
export type AsideLaunchResponse = typeof AsideLaunchResponse.Type;

/**
 * A message to an existing chat: `resume` starts a turn on an idle chat, `steer` interrupts the
 * running one, `queue` runs after the current step. While a `pendingQuestion` waits it goes in as
 * a steer, which does not answer it: only Aside can (the `open` action). Answered `{ ok: true }`.
 */
export const AsideSendRequest = Schema.Struct({
  sessionId: TrimmedNonEmptyString,
  prompt: TrimmedNonEmptyString,
  mode: Schema.Literals(["resume", "steer", "queue"]),
});
export type AsideSendRequest = typeof AsideSendRequest.Type;

/** `open` shows the chat in Aside on the server's Mac, where a waiting question can be answered. */
export const AsideSessionActionRequest = Schema.Struct({
  sessionId: TrimmedNonEmptyString,
  action: Schema.Literals(["stop", "archive", "open"]),
});
export type AsideSessionActionRequest = typeof AsideSessionActionRequest.Type;

/** Answered with the fresh `AsideStatusResponse`. */
export const AsideSettingsPatch = Schema.Struct({ saveSessions: Schema.Boolean });
export type AsideSettingsPatch = typeof AsideSettingsPatch.Type;

/** What the launch form can offer, from Aside's settings and the CLI. */
export const AsideOptionsResponse = Schema.Struct({
  /** Aside's own default for new chats. */
  defaultModel: Schema.NullOr(
    Schema.Struct({
      /** `provider/modelId`, as the launch request's `model` takes it. */
      id: Schema.String,
      provider: Schema.String,
      modelId: Schema.String,
      thinkingLevel: Schema.NullOr(Schema.String),
      speed: Schema.NullOr(Schema.String),
    }),
  ),
  /** `provider/modelId` of models recent chats used, newest first. Aside keeps no catalog of its own. */
  models: Schema.Array(Schema.String),
  efforts: Schema.Array(AsideEffort),
  speeds: Schema.Array(AsideSpeed),
  permissions: Schema.Array(AsidePermission),
  defaultPermission: Schema.NullOr(AsidePermission),
  /** Browser profiles of the CLI's current account. */
  profiles: Schema.Array(
    Schema.Struct({ id: Schema.String, label: Schema.String, connected: Schema.Boolean }),
  ),
});
export type AsideOptionsResponse = typeof AsideOptionsResponse.Type;

export const AsideErrorCode = Schema.Literals([
  "addon_disabled",
  "cli_missing",
  "saving_disabled",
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
  /** Image bytes for an `AsideTranscriptImage`; `:hash` is the sha256 in Aside's `media/<hash>` ref. */
  media: "GET /api/mattr/aside/sessions/:id/media/:hash",
  /**
   * A file in the chat's own Aside folder that an answer links or embeds. The server rewrites
   * those markdown targets to this route; `:hash` is the file's sha256, `:name` its file name.
   * Images answer with their type; other files as attachments.
   */
  files: "GET /api/mattr/aside/sessions/:id/files/:hash/:name",
  options: "GET /api/mattr/aside/options",
  launch: "POST /api/mattr/aside/launch",
  send: "POST /api/mattr/aside/send",
  action: "POST /api/mattr/aside/action",
} as const;
