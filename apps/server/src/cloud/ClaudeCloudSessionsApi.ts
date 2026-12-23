import {
  type ClaudeCloudAccountProblemNote,
  type ClaudeCloudArchiveRequest,
  type ClaudeCloudAutoAnswer,
  type ClaudeCloudEffort,
  type ClaudeCloudErrorCode,
  type ClaudeCloudInterruptRequest,
  type ClaudeCloudPendingRequest,
  type ClaudeCloudPermissionMode,
  type ClaudeCloudRemoteSession,
  type ClaudeCloudRemoteSessionsResponse,
  type ClaudeCloudRenameRequest,
  type ClaudeCloudRespondRequest,
  type ClaudeCloudSessionState,
  type ClaudeCloudSetPermissionRequest,
  type ClaudeCloudTranscriptResponse,
  type OrchestrationV2TurnItem,
  type ProviderInstanceId,
  type TrackedClaudeCloudSession,
  CLAUDE_CLOUD_SESSION_PERMISSION_MODE,
  ClaudeCloudSessionId,
  claudeCloudAllowsPromptsFor,
  claudeCloudSessionUrl,
  parseClaudeCloudPermissionMode,
  parseClaudeCloudSessionRef,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Digest from "effect/crypto/Digest";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import {
  claudeAccountConfigPath,
  readClaudeOrganizationId,
} from "../provider/claudeResetCredits.ts";
import * as ClaudeCloudRunner from "./ClaudeCloudRunner.ts";
import * as ClaudeCloudService from "./ClaudeCloudService.ts";
import {
  applyEffortEvent,
  claudeCloudCodeSessionId,
  controlResponseEvent,
  findOpenToolRequest,
  interruptEvent,
  isAutoAllowable,
  openToolRequests,
  permissionResult,
  requestToolName,
  setModelEvent,
  setPermissionModeEvent,
} from "./claudeCloudControl.ts";
import {
  type ClaudeCloudTranscriptActivity,
  mapClaudeCloudEvents,
} from "./claudeCloudTranscript.ts";
import {
  claudeCloudThreadOf,
  noticeClaudeCloudSession,
} from "./threads/claudeCloudThreadBackend.ts";

const API_BASE = "https://api.anthropic.com";
const ANTHROPIC_VERSION = "2023-06-01";
const ANTHROPIC_BETA = "ccr-byoc-2025-07-29";
const SESSIONS_LIST_LIMIT = 100;
const EVENTS_PAGE_LIMIT = 1000;
const MAX_EVENT_PAGES = 50;
const HTTP_TIMEOUT_MS = 20_000;
const KEYCHAIN_TIMEOUT_MS = 10_000;
const TRANSCRIPT_CACHE_MAX_ENTRIES = 12;
const TRANSCRIPT_FETCH_MIN_INTERVAL_MS = 1_000;
// Agents' status reads take a transcript this recent rather than reading again.
const OPEN_PROMPT_MAX_AGE_MS = 5_000;

export const CLAUDE_CLOUD_REFRESH_REQUIRED_DETAIL =
  "Claude's sign-in needs a refresh: run any Claude chat or `claude` once.";

const fail = (code: ClaudeCloudErrorCode, message: string) =>
  Effect.fail(new ClaudeCloudService.ClaudeCloudError({ code, message }));

const OAuthCredentials = Schema.Struct({
  claudeAiOauth: Schema.optional(
    Schema.Struct({
      accessToken: Schema.optional(Schema.String),
      expiresAt: Schema.optional(Schema.Number),
    }),
  ),
});
const decodeOAuthCredentials = Schema.decodeUnknownOption(Schema.fromJsonString(OAuthCredentials));

const PostTurnSummarySchema = Schema.Struct({
  status_category: Schema.optional(Schema.NullOr(Schema.String)),
  status_detail: Schema.optional(Schema.NullOr(Schema.String)),
  recent_action: Schema.optional(Schema.NullOr(Schema.String)),
  needs_action: Schema.optional(Schema.NullOr(Schema.String)),
});

const ContextUsageSchema = Schema.Struct({
  used_tokens: Schema.optional(Schema.NullOr(Schema.Number)),
  max_tokens: Schema.optional(Schema.NullOr(Schema.Number)),
});

const ExternalMetadataSchema = Schema.Struct({
  current_branches: Schema.optional(Schema.Unknown),
  context_usage: Schema.optional(Schema.NullOr(ContextUsageSchema)),
  last_served_model: Schema.optional(Schema.NullOr(Schema.String)),
  post_turn_summary: Schema.optional(Schema.NullOr(PostTurnSummarySchema)),
});

const SessionSourceSchema = Schema.Struct({
  type: Schema.optional(Schema.NullOr(Schema.String)),
  url: Schema.optional(Schema.NullOr(Schema.String)),
});

const SessionOutcomeSchema = Schema.Struct({
  type: Schema.optional(Schema.NullOr(Schema.String)),
  git_info: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        repo: Schema.optional(Schema.NullOr(Schema.String)),
        branches: Schema.optional(Schema.NullOr(Schema.Array(Schema.String))),
      }),
    ),
  ),
});

const SessionContextSchema = Schema.Struct({
  sources: Schema.optional(Schema.NullOr(Schema.Array(SessionSourceSchema))),
  outcomes: Schema.optional(Schema.NullOr(Schema.Array(SessionOutcomeSchema))),
  cwd: Schema.optional(Schema.NullOr(Schema.String)),
  model: Schema.optional(Schema.NullOr(Schema.String)),
  permission_mode: Schema.optional(Schema.NullOr(Schema.String)),
});

const RemoteSessionApiSchema = Schema.Struct({
  id: Schema.String,
  title: Schema.optional(Schema.NullOr(Schema.String)),
  session_status: Schema.optional(Schema.NullOr(Schema.String)),
  status_bucket: Schema.optional(Schema.NullOr(Schema.String)),
  unread: Schema.optional(Schema.NullOr(Schema.Boolean)),
  connection_status: Schema.optional(Schema.NullOr(Schema.String)),
  environment_kind: Schema.optional(Schema.NullOr(Schema.String)),
  origin: Schema.optional(Schema.NullOr(Schema.String)),
  created_at: Schema.optional(Schema.NullOr(Schema.String)),
  updated_at: Schema.optional(Schema.NullOr(Schema.String)),
  configured_model: Schema.optional(Schema.NullOr(Schema.String)),
  post_turn_summary: Schema.optional(Schema.NullOr(PostTurnSummarySchema)),
  external_metadata: Schema.optional(Schema.NullOr(ExternalMetadataSchema)),
  session_context: Schema.optional(Schema.NullOr(SessionContextSchema)),
});
type RemoteSessionApi = typeof RemoteSessionApiSchema.Type;

const RemoteSessionsListResponseSchema = Schema.Struct({
  data: Schema.Array(RemoteSessionApiSchema),
  has_more: Schema.optional(Schema.Boolean),
  first_id: Schema.optional(Schema.NullOr(Schema.String)),
  last_id: Schema.optional(Schema.NullOr(Schema.String)),
});

const RemoteSessionEventsPageSchema = Schema.Struct({
  data: Schema.Array(Schema.Record(Schema.String, Schema.Unknown)),
  has_more: Schema.optional(Schema.Boolean),
  first_id: Schema.optional(Schema.NullOr(Schema.String)),
  last_id: Schema.optional(Schema.NullOr(Schema.String)),
});

const decodeSessionId = Schema.decodeUnknownOption(ClaudeCloudSessionId);
const encodeUnknownJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const EPOCH_ISO = "1970-01-01T00:00:00.000Z";

const GITHUB_REPO_PATTERN =
  /^(?:https?:\/\/(?:[^@/]+@)?github\.com\/|git@github\.com:|ssh:\/\/(?:[^@/]+@)?github\.com\/)([^/\s]+\/[^/\s?#]+?)(?:\.git)?\/?$/i;

const HEX_PATTERN = /^[0-9a-fA-F]+$/;

export const claudeKeychainServiceName = Effect.fn(
  "ClaudeCloudSessionsApi.claudeKeychainServiceName",
)(function* (configDir: string | undefined) {
  if (configDir === undefined) return "Claude Code-credentials";
  const digester = yield* Digest.Digest;
  const suffix = (yield* digester
    .digest(Digest.sha256, new TextEncoder().encode(configDir))
    .pipe(Effect.map(Hex.encode))).slice(0, 8);
  return `Claude Code-credentials-${suffix}`;
});

// The Keychain account `claude` stores its item under. Other tools can add a same-named service
// under another account (e.g. "unknown", holding only MCP sign-ins), so reads must name it.
const claudeKeychainAccount = (env: NodeJS.ProcessEnv, username: string | null) =>
  env.USER?.trim() || username || "claude-code-user";

interface OAuthToken {
  readonly accessToken: Redacted.Redacted<string>;
  readonly expiresAt: number | null;
}

type ParsedCredentials = OAuthToken | { readonly problem: string };

const parseOAuthCredentials = (raw: string): ParsedCredentials => {
  const unreadable = {
    problem: "Claude credentials could not be read. Run `claude` once to sign in.",
  };
  const trimmed = raw.trim();
  if (trimmed.length === 0) return unreadable;
  let jsonText: string;
  if (trimmed.startsWith("{")) {
    jsonText = trimmed;
  } else if (trimmed.length % 2 === 0 && HEX_PATTERN.test(trimmed)) {
    jsonText = Buffer.from(trimmed, "hex").toString("utf8").replace(/\0+$/g, "").trim();
  } else {
    return unreadable;
  }
  const parsed = decodeOAuthCredentials(jsonText);
  if (Option.isNone(parsed)) return unreadable;
  const oauth = parsed.value.claudeAiOauth;
  if (oauth === undefined) {
    return { problem: "Claude has no claude.ai sign-in saved. Run `claude` once to sign in." };
  }
  const accessToken = oauth.accessToken?.trim();
  if (!accessToken) {
    return { problem: "Claude is signed out. Run `claude` and sign in again." };
  }
  const expiresAt = oauth.expiresAt;
  return {
    accessToken: Redacted.make(accessToken),
    expiresAt: typeof expiresAt === "number" && Number.isFinite(expiresAt) ? expiresAt : null,
  };
};

const nonEmpty = (value: string | null | undefined): string | null => {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
};

const extractRepository = (raw: RemoteSessionApi): string | null => {
  for (const source of raw.session_context?.sources ?? []) {
    const url = nonEmpty(source.url);
    if (url === null) continue;
    const match = GITHUB_REPO_PATTERN.exec(url);
    if (match?.[1]) return match[1];
  }
  for (const outcome of raw.session_context?.outcomes ?? []) {
    const repo = nonEmpty(outcome.git_info?.repo);
    if (repo !== null) return repo;
  }
  return null;
};

const extractBranch = (
  raw: RemoteSessionApi,
  tracked: TrackedClaudeCloudSession | null,
): string | null => {
  const branches = raw.external_metadata?.current_branches;
  if (Array.isArray(branches)) {
    for (const entry of branches) {
      const value = nonEmpty(typeof entry === "string" ? entry : null);
      if (value !== null) return value;
    }
  } else if (branches !== null && typeof branches === "object") {
    for (const entry of Object.values(branches as Record<string, unknown>)) {
      const value = nonEmpty(typeof entry === "string" ? entry : null);
      if (value !== null) return value;
    }
  }
  for (const outcome of raw.session_context?.outcomes ?? []) {
    for (const branch of outcome.git_info?.branches ?? []) {
      const value = nonEmpty(branch);
      if (value !== null) return value;
    }
  }
  return tracked?.branch ?? null;
};

export function mapClaudeCloudSessionState(input: {
  readonly sessionStatus: string | null | undefined;
  readonly postTurnSummaryCategory: string | null | undefined;
  readonly transcriptActivity?: ClaudeCloudTranscriptActivity | null;
}): ClaudeCloudSessionState {
  if (input.sessionStatus === "archived") return "archived";
  // A permission prompt keeps the session "running" in the API while it waits on the user.
  if (input.transcriptActivity === "needs_input") return "needs_input";
  if (input.sessionStatus === "running" || input.sessionStatus === "pending") return "running";
  if (input.postTurnSummaryCategory === "need_input") return "needs_input";
  if (input.transcriptActivity !== undefined && input.transcriptActivity !== null) {
    return input.transcriptActivity;
  }
  return "idle";
}

const mapRemoteSession = (input: {
  readonly raw: RemoteSessionApi;
  readonly instanceId: ProviderInstanceId;
  readonly tracked: TrackedClaudeCloudSession | null;
  readonly transcriptActivity?: ClaudeCloudTranscriptActivity | null;
  /** The transcript's newest reported mode; the session record often leaves it out. */
  readonly transcriptPermissionMode?: ClaudeCloudPermissionMode | null;
}): ClaudeCloudRemoteSession | null => {
  const validId = decodeSessionId(input.raw.id);
  if (Option.isNone(validId)) return null;
  const id = validId.value;
  const summaryObj =
    input.raw.post_turn_summary ?? input.raw.external_metadata?.post_turn_summary ?? null;
  const createdAt = nonEmpty(input.raw.created_at) ?? input.tracked?.createdAt ?? EPOCH_ISO;
  const updatedAt =
    nonEmpty(input.raw.updated_at) ??
    nonEmpty(input.raw.created_at) ??
    input.tracked?.lastMessageAt ??
    input.tracked?.createdAt ??
    createdAt;
  const usage = input.raw.external_metadata?.context_usage;
  const contextUsage =
    usage !== null &&
    usage !== undefined &&
    typeof usage.used_tokens === "number" &&
    Number.isFinite(usage.used_tokens) &&
    usage.used_tokens >= 0 &&
    typeof usage.max_tokens === "number" &&
    Number.isFinite(usage.max_tokens) &&
    usage.max_tokens >= 0
      ? {
          usedTokens: Math.floor(usage.used_tokens),
          maxTokens: Math.floor(usage.max_tokens),
        }
      : null;

  return {
    id,
    url: claudeCloudSessionUrl(id),
    title: nonEmpty(input.raw.title) ?? input.tracked?.title ?? "Cloud session",
    instanceId: input.instanceId,
    state: mapClaudeCloudSessionState({
      sessionStatus: input.raw.session_status,
      postTurnSummaryCategory: summaryObj?.status_category,
      ...(input.transcriptActivity === undefined
        ? {}
        : { transcriptActivity: input.transcriptActivity }),
    }),
    unread: input.raw.unread === true,
    origin: nonEmpty(input.raw.origin),
    repository: extractRepository(input.raw),
    branch: extractBranch(input.raw, input.tracked),
    model:
      nonEmpty(input.raw.configured_model) ??
      nonEmpty(input.raw.session_context?.model) ??
      nonEmpty(input.raw.external_metadata?.last_served_model),
    createdAt,
    updatedAt,
    summary: nonEmpty(summaryObj?.status_detail) ?? nonEmpty(summaryObj?.recent_action),
    needsAction: nonEmpty(summaryObj?.needs_action),
    contextUsage,
    // The session's own record follows mode changes; status events that carry one are dropped as noise.
    permissionMode:
      parseClaudeCloudPermissionMode(input.raw.session_context?.permission_mode) ??
      input.transcriptPermissionMode ??
      null,
    tracked: input.tracked,
  };
};

const trackedFallbackSession = (tracked: TrackedClaudeCloudSession): ClaudeCloudRemoteSession => ({
  id: tracked.id,
  url: tracked.url,
  title: tracked.title,
  instanceId: tracked.instanceId,
  state: "idle",
  unread: false,
  origin: "cli",
  repository: null,
  branch: tracked.branch,
  model: null,
  createdAt: tracked.createdAt,
  updatedAt: tracked.lastMessageAt ?? tracked.createdAt,
  summary: tracked.lastReplyPreview,
  needsAction: null,
  contextUsage: null,
  tracked,
});

const eventUuid = (event: Readonly<Record<string, unknown>>): string | null =>
  nonEmpty(typeof event.uuid === "string" ? event.uuid : null);

// Events the transcript never shows; dropping them at ingest keeps cached sessions small.
/** More sessions and prompts than are ever watched at once (200 are tracked). */
const REMEMBERED_MAX = 1_000;
const dropOldest = <K>(
  kept: { readonly size: number; keys(): Iterator<K>; delete(key: K): boolean },
  max: number,
) => {
  while (kept.size > max) {
    const oldest = kept.keys().next();
    if (oldest.done) return;
    kept.delete(oldest.value);
  }
};

const NOISE_EVENT_TYPES = new Set(["env_manager_log", "tool_progress", "rate_limit_event"]);
const NOISE_SYSTEM_SUBTYPES = new Set(["status", "hook_started", "hook_response"]);
const isTranscriptNoise = (event: Readonly<Record<string, unknown>>): boolean =>
  (typeof event.type === "string" && NOISE_EVENT_TYPES.has(event.type)) ||
  (event.type === "system" &&
    typeof event.subtype === "string" &&
    NOISE_SYSTEM_SUBTYPES.has(event.subtype));

const sortSessionsNewestFirst = (sessions: Array<ClaudeCloudRemoteSession>) =>
  sessions.sort((a, b) => {
    const aMs = Date.parse(a.updatedAt);
    const bMs = Date.parse(b.updatedAt);
    if (Number.isFinite(aMs) && Number.isFinite(bMs) && aMs !== bMs) {
      return bMs - aMs;
    }
    const isoCmp = b.updatedAt.localeCompare(a.updatedAt);
    if (isoCmp !== 0) return isoCmp;
    return a.id.localeCompare(b.id);
  });

interface CachedCredentials extends OAuthToken {
  readonly organizationUuid: string | null;
}

// The API can store an event moments after later ones, so a cursor at the newest event skips it.
// Each refresh re-reads this much history and slots late events in by time.
const EVENT_OVERLAP_MS = 60_000;

const eventTimeMs = (event: Readonly<Record<string, unknown>>): number | null => {
  const ms = typeof event.created_at === "string" ? Date.parse(event.created_at) : Number.NaN;
  return Number.isFinite(ms) ? ms : null;
};

interface EventMark {
  readonly id: string;
  readonly at: number;
}

/** The newest event at least the overlap older than the newest one; refreshes read after it. */
const overlapCursor = (marks: ReadonlyArray<EventMark>): string | null => {
  const newest = marks.at(-1);
  if (newest === undefined) return null;
  for (let index = marks.length - 1; index >= 0; index -= 1) {
    if (marks[index]!.at <= newest.at - EVENT_OVERLAP_MS) return marks[index]!.id;
  }
  return null;
};

/** Keeps the cursor mark and everything after it. */
const trimMarks = (marks: ReadonlyArray<EventMark>): ReadonlyArray<EventMark> => {
  const cursor = overlapCursor(marks);
  if (cursor === null) return marks;
  const index = marks.findIndex((mark) => mark.id === cursor);
  return marks.slice(index);
};

const insertByTime = (
  events: Array<Record<string, unknown>>,
  event: Record<string, unknown>,
): void => {
  const at = eventTimeMs(event);
  let index = events.length;
  if (at !== null) {
    while (index > 0) {
      const previous = eventTimeMs(events[index - 1]!);
      if (previous === null || previous <= at) break;
      index -= 1;
    }
  }
  events.splice(index, 0, event);
};

interface TranscriptCacheEntry {
  readonly sessionId: string;
  readonly instanceId: ProviderInstanceId;
  readonly lastFetchedAt: number;
  /** Fetched events with times, trimmed to the overlap window plus its cursor. */
  readonly eventMarks: ReadonlyArray<EventMark>;
  readonly rawEvents: ReadonlyArray<Record<string, unknown>>;
  readonly seenEventUuids: ReadonlySet<string>;
  readonly session: ClaudeCloudRemoteSession;
  readonly rev: number;
  readonly itemState: ReadonlyMap<string, { readonly json: string; readonly rev: number }>;
  readonly turnItems: ReadonlyArray<OrchestrationV2TurnItem>;
  readonly pendingRequest: ClaudeCloudPendingRequest | null;
  readonly activity: ClaudeCloudTranscriptActivity | null;
  readonly permissionMode: ClaudeCloudPermissionMode | null;
  /** Which of Matter's own answers the mapping drew, so a new one maps again. */
  readonly autoAnswerKey: string;
}

interface ClaudeCloudSessionsApiEventsPage {
  readonly events: ReadonlyArray<Record<string, unknown>>;
  readonly lastId: string | null;
}

interface ClaudeCloudAutoAnswerOutcome {
  readonly session: ClaudeCloudRemoteSession;
  /** What still waits after Matter's answers: a question, a plan, or a prompt left to the agent. */
  readonly pendingRequest: ClaudeCloudPendingRequest | null;
  readonly answered: ReadonlyArray<ClaudeCloudAutoAnswer>;
  /** Matter's post failed: the prompt shows again and is retried after a back-off. */
  readonly failed: boolean;
}

/** Waits before retrying a failed automatic answer; after the last, the prompt stays shown. */
const AUTO_ANSWER_RETRY_MS: ReadonlyArray<number> = [5_000, 15_000, 60_000];

/** Journal entries kept per session; older ones drop off the transcript. */
const AUTO_ANSWER_JOURNAL_MAX = 50;

const autoAnswerKeyOf = (tracked: TrackedClaudeCloudSession | null) =>
  (tracked?.autoAnswers ?? []).map((answer) => answer.requestId).join(",");

export interface ClaudeCloudSessionsApiOptions {
  readonly mapEvents?: typeof mapClaudeCloudEvents;
}

export class ClaudeCloudSessionsApi extends Context.Service<
  ClaudeCloudSessionsApi,
  {
    readonly listRemoteSessions: (options?: {
      readonly includeArchived?: boolean;
    }) => Effect.Effect<ClaudeCloudRemoteSessionsResponse, ClaudeCloudService.ClaudeCloudError>;
    readonly getSession: (input: {
      readonly sessionId: string;
      readonly instanceId?: ProviderInstanceId;
    }) => Effect.Effect<ClaudeCloudRemoteSession, ClaudeCloudService.ClaudeCloudError>;
    readonly listEventsAfter: (input: {
      readonly sessionId: string;
      readonly afterId?: string | null;
      readonly instanceId?: ProviderInstanceId;
    }) => Effect.Effect<ClaudeCloudSessionsApiEventsPage, ClaudeCloudService.ClaudeCloudError>;
    readonly getTranscript: (input: {
      readonly sessionId: string;
      readonly sinceRev?: number;
      readonly instanceId?: ProviderInstanceId;
    }) => Effect.Effect<ClaudeCloudTranscriptResponse, ClaudeCloudService.ClaudeCloudError>;
    /** Posts events as the CLI does: a user message, a control request or a control response. */
    readonly postSessionEvents: (input: {
      readonly sessionId: string;
      readonly instanceId?: ProviderInstanceId;
      readonly events: ReadonlyArray<Record<string, unknown>>;
    }) => Effect.Effect<void, ClaudeCloudService.ClaudeCloudError>;
    readonly interruptSession: (
      input: ClaudeCloudInterruptRequest,
    ) => Effect.Effect<void, ClaudeCloudService.ClaudeCloudError>;
    /**
     * Answers a permission, question or plan prompt, for the user or the launching chat's agent.
     * An agent's Always allow adds only narrow rules (`narrow`).
     */
    readonly respondToRequest: (
      input: ClaudeCloudRespondRequest,
      options?: { readonly narrow?: boolean },
    ) => Effect.Effect<void, ClaudeCloudService.ClaudeCloudError>;
    /** Changes a session's permission mode. Full access (`fullAccess`) is the user's only. */
    readonly setPermissionMode: (
      input: ClaudeCloudSetPermissionRequest,
    ) => Effect.Effect<void, ClaudeCloudService.ClaudeCloudError>;
    readonly setArchived: (
      input: ClaudeCloudArchiveRequest,
    ) => Effect.Effect<void, ClaudeCloudService.ClaudeCloudError>;
    /** Retitles a session where claude.ai and the CLI show it. */
    readonly renameSession: (
      input: ClaudeCloudRenameRequest,
    ) => Effect.Effect<void, ClaudeCloudService.ClaudeCloudError>;
    /**
     * Switches a session's model and effort with the control requests the CLI's own model picker
     * posts. Used right after a launch, in case `--model`/`--effort` did not reach the session.
     */
    readonly configureSession: (input: {
      readonly sessionId: string;
      readonly instanceId?: ProviderInstanceId;
      readonly model?: string;
      readonly effort?: ClaudeCloudEffort;
    }) => Effect.Effect<void, ClaudeCloudService.ClaudeCloudError>;
    /**
     * Reads a tracked session fresh and allows its open in-sandbox permission prompts when the
     * user's setting (or the session's Full access) says Matter answers them. Each prompt once,
     * with plain allow; a failed post backs off and leaves the prompt shown.
     */
    readonly autoAnswer: (
      session: TrackedClaudeCloudSession,
    ) => Effect.Effect<ClaudeCloudAutoAnswerOutcome, ClaudeCloudService.ClaudeCloudError>;
    /** What a session waits on, from a cached read (at most 5 s old). Never writes. */
    readonly openPrompt: (input: {
      readonly sessionId: string;
      readonly instanceId?: ProviderInstanceId;
    }) => Effect.Effect<ClaudeCloudPendingRequest | null, ClaudeCloudService.ClaudeCloudError>;
    readonly knownInstanceId: (sessionRef: string) => Effect.Effect<ProviderInstanceId | undefined>;
  }
>()("t3/cloud/ClaudeCloudSessionsApi") {}

export const make = Effect.fn("ClaudeCloudSessionsApi.make")(function* (
  options?: ClaudeCloudSessionsApiOptions,
) {
  const cloud = yield* ClaudeCloudService.ClaudeCloudService;
  const runner = yield* ClaudeCloudRunner.ClaudeCloudRunner;
  const httpClient = yield* HttpClient.HttpClient;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const digester = yield* Digest.Digest;
  const home = yield* HostProcess.HomeDirectory;
  const platform = yield* HostProcess.Platform;
  const hostEnv = yield* HostProcess.Environment;
  const hostUsername = yield* HostProcess.Username;
  const fsServices = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
  const serviceScope = yield* Effect.scope;
  const mapEvents = options?.mapEvents ?? mapClaudeCloudEvents;

  const tokenCache = yield* Ref.make<ReadonlyMap<ProviderInstanceId, CachedCredentials>>(new Map());
  const knownInstances = yield* Ref.make<ReadonlyMap<string, ProviderInstanceId>>(new Map());
  const transcriptCache = yield* Ref.make<ReadonlyMap<string, TranscriptCacheEntry>>(new Map());
  const inFlightFetches = new Map<
    string,
    Deferred.Deferred<TranscriptCacheEntry, ClaudeCloudService.ClaudeCloudError>
  >();

  const rememberSessionInstance = (sessionId: string, instanceId: ProviderInstanceId) =>
    Ref.update(knownInstances, (current) => {
      if (current.get(sessionId) === instanceId) return current;
      const next = new Map(current);
      next.set(sessionId, instanceId);
      dropOldest(next, REMEMBERED_MAX);
      return next;
    });

  const touchTranscriptCache = (sessionId: string) =>
    Ref.modify(transcriptCache, (current) => {
      const entry = current.get(sessionId);
      if (entry === undefined) return [undefined, current] as const;
      const next = new Map(current);
      next.delete(sessionId);
      next.set(sessionId, entry);
      return [entry, next] as const;
    });

  const putTranscriptCache = (entry: TranscriptCacheEntry) =>
    Ref.update(transcriptCache, (current) => {
      const next = new Map(current);
      next.delete(entry.sessionId);
      next.set(entry.sessionId, entry);
      while (next.size > TRANSCRIPT_CACHE_MAX_ENTRIES) {
        const oldestKey = next.keys().next().value;
        if (oldestKey === undefined) break;
        next.delete(oldestKey);
      }
      return next;
    });

  const readCredentials = Effect.fn("ClaudeCloudSessionsApi.readCredentials")(function* (
    account: ClaudeCloudService.ClaudeCloudAccountLaunch,
  ) {
    let raw: string;
    if (platform === "darwin") {
      const serviceName = yield* claudeKeychainServiceName(account.configDir).pipe(
        Effect.provideService(Digest.Digest, digester),
      );
      const findPassword = (accountArgs: ReadonlyArray<string>) =>
        runner
          .exec({
            command: "security",
            args: ["find-generic-password", ...accountArgs, "-s", serviceName, "-w"],
            cwd: home,
            env: process.env,
            timeoutMs: KEYCHAIN_TIMEOUT_MS,
          })
          .pipe(
            Effect.mapError(
              () =>
                // oxlint-disable-next-line t3code/require-error-cause -- wire error with no cause field; clients show only this message
                new ClaudeCloudService.ClaudeCloudError({
                  code: "api_unavailable",
                  message: "Could not read Claude credentials from Keychain.",
                }),
            ),
          );
      let result = yield* findPassword(["-a", claudeKeychainAccount(hostEnv, hostUsername)]);
      // Items written under another account name (older CLIs) still load.
      if (!result.timedOut && result.exitCode !== 0) result = yield* findPassword([]);
      if (result.timedOut || result.exitCode !== 0) {
        return yield* fail("api_unavailable", "Could not read Claude credentials from Keychain.");
      }
      raw = result.stdout;
    } else {
      const credentialsPath = path.join(account.resolvedHomePath, ".credentials.json");
      raw = yield* fileSystem.readFileString(credentialsPath).pipe(
        Effect.mapError(
          () =>
            // oxlint-disable-next-line t3code/require-error-cause -- wire error with no cause field; clients show only this message
            new ClaudeCloudService.ClaudeCloudError({
              code: "api_unavailable",
              message: "Could not read Claude credentials file.",
            }),
        ),
      );
    }

    const parsed = parseOAuthCredentials(raw);
    if ("problem" in parsed) return yield* fail("api_unavailable", parsed.problem);
    const accountConfigPath = yield* claudeAccountConfigPath(account.configDir).pipe(
      Effect.provide(fsServices),
    );
    const organizationUuid =
      (yield* readClaudeOrganizationId(accountConfigPath).pipe(Effect.provide(fsServices))) ?? null;
    return {
      accessToken: parsed.accessToken,
      expiresAt: parsed.expiresAt,
      organizationUuid,
    } satisfies CachedCredentials;
  });

  const evictToken = (instanceId: ProviderInstanceId) =>
    Ref.update(tokenCache, (current) => {
      if (!current.has(instanceId)) return current;
      const next = new Map(current);
      next.delete(instanceId);
      return next;
    });

  // Reads from memory until expired; on expiry or forceReload (401), re-reads once without ever refreshing or writing credentials.
  const resolveCredentials = Effect.fn("ClaudeCloudSessionsApi.resolveCredentials")(function* (
    account: ClaudeCloudService.ClaudeCloudAccountLaunch,
    forceReload: boolean,
  ) {
    const now = yield* Clock.currentTimeMillis;
    if (!forceReload) {
      const cached = (yield* Ref.get(tokenCache)).get(account.instanceId);
      if (cached !== undefined && (cached.expiresAt === null || cached.expiresAt > now)) {
        return cached;
      }
    }
    yield* evictToken(account.instanceId);
    const fresh = yield* readCredentials(account);
    const checkedAt = yield* Clock.currentTimeMillis;
    if (fresh.expiresAt !== null && fresh.expiresAt <= checkedAt) {
      return yield* fail("api_unavailable", CLAUDE_CLOUD_REFRESH_REQUIRED_DETAIL);
    }
    yield* Ref.update(tokenCache, (current) => new Map(current).set(account.instanceId, fresh));
    return fresh;
  });

  const executeGet = Effect.fn("ClaudeCloudSessionsApi.executeGet")(function* (
    creds: CachedCredentials,
    urlPath: string,
    urlParams?: Readonly<Record<string, string>>,
  ) {
    const headers: Record<string, string> = {
      authorization: `Bearer ${Redacted.value(creds.accessToken)}`,
      "anthropic-version": ANTHROPIC_VERSION,
      "anthropic-beta": ANTHROPIC_BETA,
      ...(creds.organizationUuid !== null ? { "x-organization-uuid": creds.organizationUuid } : {}),
    };
    const request = HttpClientRequest.get(
      `${API_BASE}${urlPath}`,
      urlParams === undefined ? undefined : { urlParams },
    ).pipe(HttpClientRequest.setHeaders(headers));

    return yield* httpClient.execute(request).pipe(
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
      Effect.timeout(Duration.millis(HTTP_TIMEOUT_MS)),
      Effect.mapError(
        () =>
          // oxlint-disable-next-line t3code/require-error-cause -- wire error with no cause field; clients show only this message
          new ClaudeCloudService.ClaudeCloudError({
            code: "api_unavailable",
            message: "Could not reach the Claude sessions API.",
          }),
      ),
    );
  });

  const apiGetJson = Effect.fn("ClaudeCloudSessionsApi.apiGetJson")(function* <
    S extends Schema.Top & { readonly DecodingServices: never },
  >(
    account: ClaudeCloudService.ClaudeCloudAccountLaunch,
    urlPath: string,
    schema: S,
    urlParams?: Readonly<Record<string, string>>,
  ) {
    const creds = yield* resolveCredentials(account, false);
    let response = yield* executeGet(creds, urlPath, urlParams);
    if (response.status === 401) {
      const reloaded = yield* resolveCredentials(account, true);
      response = yield* executeGet(reloaded, urlPath, urlParams);
      if (response.status === 401) {
        yield* evictToken(account.instanceId);
        return yield* fail("api_unavailable", CLAUDE_CLOUD_REFRESH_REQUIRED_DETAIL);
      }
    }
    if (response.status === 404) {
      return yield* fail("not_found", "Cloud session was not found.");
    }
    if (response.status < 200 || response.status >= 300) {
      return yield* fail(
        "api_unavailable",
        `Claude sessions API returned HTTP ${response.status}.`,
      );
    }
    return yield* HttpClientResponse.schemaBodyJson(schema)(response).pipe(
      Effect.timeout(Duration.millis(HTTP_TIMEOUT_MS)),
      Effect.mapError(
        () =>
          // oxlint-disable-next-line t3code/require-error-cause -- wire error with no cause field; clients show only this message
          new ClaudeCloudService.ClaudeCloudError({
            code: "api_unavailable",
            message: "Claude sessions API returned an unexpected response.",
          }),
      ),
    );
  });

  const executePost = Effect.fn("ClaudeCloudSessionsApi.executePost")(function* (
    creds: CachedCredentials,
    urlPath: string,
    body: unknown,
    method: "POST" | "PATCH" = "POST",
  ) {
    const url = `${API_BASE}${urlPath}`;
    const request = (
      method === "PATCH" ? HttpClientRequest.patch(url) : HttpClientRequest.post(url)
    ).pipe(
      HttpClientRequest.setHeaders({
        authorization: `Bearer ${Redacted.value(creds.accessToken)}`,
        "anthropic-version": ANTHROPIC_VERSION,
        // The CLI sends the beta only on the legacy `/v1/sessions` paths.
        ...(urlPath.startsWith("/v1/code/") ? {} : { "anthropic-beta": ANTHROPIC_BETA }),
        ...(creds.organizationUuid !== null
          ? { "x-organization-uuid": creds.organizationUuid }
          : {}),
      }),
      HttpClientRequest.bodyJsonUnsafe(body),
    );
    return yield* httpClient.execute(request).pipe(
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
      Effect.timeout(Duration.millis(HTTP_TIMEOUT_MS)),
      Effect.mapError(
        () =>
          // oxlint-disable-next-line t3code/require-error-cause -- wire error with no cause field; clients show only this message
          new ClaudeCloudService.ClaudeCloudError({
            code: "api_unavailable",
            message: "Could not reach the Claude sessions API.",
          }),
      ),
    );
  });

  /** The API's own words for a refused write, never the request or the token. */
  const refusalDetail = (response: HttpClientResponse.HttpClientResponse) =>
    response.json.pipe(
      Effect.map((body) => {
        const message = Reflect.get(Reflect.get(Object(body), "error") ?? {}, "message");
        return typeof message === "string" && message.trim().length > 0
          ? ` ${message.trim().slice(0, 300)}`
          : "";
      }),
      Effect.timeout(Duration.millis(HTTP_TIMEOUT_MS)),
      Effect.orElseSucceed(() => ""),
    );

  /**
   * POSTs with the sign-in Claude's CLI stored; never refreshes it. 409 means the session is
   * already where the write puts it (archived, unarchived), which callers may treat as done.
   */
  const apiPost = Effect.fn("ClaudeCloudSessionsApi.apiPost")(function* (
    account: ClaudeCloudService.ClaudeCloudAccountLaunch,
    urlPath: string,
    body: unknown,
    options?: { readonly conflictOk?: boolean; readonly method?: "POST" | "PATCH" },
  ) {
    const creds = yield* resolveCredentials(account, false);
    let response = yield* executePost(creds, urlPath, body, options?.method);
    if (response.status === 401) {
      const reloaded = yield* resolveCredentials(account, true);
      response = yield* executePost(reloaded, urlPath, body, options?.method);
      if (response.status === 401) {
        yield* evictToken(account.instanceId);
        return yield* fail("api_unavailable", CLAUDE_CLOUD_REFRESH_REQUIRED_DETAIL);
      }
    }
    if (response.status === 409 && options?.conflictOk === true) return;
    if (response.status === 404) return yield* fail("not_found", "Cloud session was not found.");
    if (response.status < 200 || response.status >= 300) {
      const detail = yield* refusalDetail(response);
      return yield* fail(
        "api_unavailable",
        `Claude sessions API refused the change (HTTP ${response.status}).${detail}`,
      );
    }
  });

  const requireValidSessionId = (ref: string) => {
    const id = parseClaudeCloudSessionRef(ref);
    return id === null
      ? fail("invalid_request", "Pass a cse_… or session_… id, or a claude.ai/code link.")
      : Effect.succeed(id);
  };

  const resolveAccountCandidates = Effect.fn("ClaudeCloudSessionsApi.resolveAccountCandidates")(
    function* (sessionId: string, requestedInstanceId?: ProviderInstanceId) {
      const accounts = yield* cloud.listClaudeAccounts();
      const known = (yield* Ref.get(knownInstances)).get(sessionId);
      const trackedList = yield* cloud.listSessions();
      const tracked = trackedList.find((entry) => entry.id === sessionId) ?? null;
      const targetId = requestedInstanceId ?? known ?? tracked?.instanceId;

      if (targetId !== undefined) {
        const account = accounts.find((entry) => entry.instanceId === targetId);
        if (account === undefined) {
          return yield* fail("invalid_request", `No Claude instance named "${targetId}".`);
        }
        if (!account.account.ready) {
          return yield* fail(
            "account_not_ready",
            `${account.displayName} can't read cloud sessions: ${account.account.detail ?? account.account.problem ?? "not ready"}`,
          );
        }
        return {
          candidates: [account] as ReadonlyArray<ClaudeCloudService.ClaudeCloudAccountLaunch>,
          tracked,
        };
      }

      const ready = accounts.filter((entry) => entry.account.ready);
      if (ready.length === 0) {
        return yield* fail("account_not_ready", "No Claude instance has a ready claude.ai login.");
      }
      return { candidates: ready, tracked };
    },
  );

  const fetchRawSession = Effect.fn("ClaudeCloudSessionsApi.fetchRawSession")(function* (
    account: ClaudeCloudService.ClaudeCloudAccountLaunch,
    sessionId: string,
  ) {
    return yield* apiGetJson(
      account,
      `/v1/sessions/${encodeURIComponent(sessionId)}`,
      RemoteSessionApiSchema,
    );
  });

  const fetchEventsAfterForAccount = Effect.fn("ClaudeCloudSessionsApi.fetchEventsAfterForAccount")(
    function* (
      account: ClaudeCloudService.ClaudeCloudAccountLaunch,
      sessionId: string,
      afterId: string | null,
    ) {
      const events: Array<Record<string, unknown>> = [];
      let cursor = afterId;
      let pages = 0;

      while (pages < MAX_EVENT_PAGES) {
        pages += 1;
        const prevCursor = cursor;
        const page = yield* apiGetJson(
          account,
          `/v1/sessions/${encodeURIComponent(sessionId)}/events`,
          RemoteSessionEventsPageSchema,
          {
            limit: String(EVENTS_PAGE_LIMIT),
            ...(cursor !== null ? { after_id: cursor } : {}),
          },
        );
        for (const item of page.data) {
          events.push(item);
        }
        const lastEvent = page.data.at(-1);
        const nextCursor = nonEmpty(page.last_id) ?? (lastEvent ? eventUuid(lastEvent) : null);
        if (nextCursor !== null) {
          cursor = nextCursor;
        }
        if (
          page.has_more !== true ||
          page.data.length === 0 ||
          nextCursor === null ||
          nextCursor === prevCursor
        ) {
          break;
        }
      }

      return { events, lastId: cursor } satisfies ClaudeCloudSessionsApiEventsPage;
    },
  );

  const listRemoteSessions = Effect.fn("ClaudeCloudSessionsApi.listRemoteSessions")(
    function* (input?: { readonly includeArchived?: boolean }) {
      const includeArchived = input?.includeArchived === true;
      const accounts = yield* cloud.listClaudeAccounts();
      const trackedList = yield* cloud.listSessions();
      const trackedById = new Map<string, TrackedClaudeCloudSession>(
        trackedList.map((session) => [session.id, session]),
      );

      const readyAccounts = accounts.filter((entry) => entry.account.ready);
      const perAccountResults = yield* Effect.forEach(
        readyAccounts,
        (account) =>
          apiGetJson(account, "/v1/sessions", RemoteSessionsListResponseSchema, {
            limit: String(SESSIONS_LIST_LIMIT),
          }).pipe(
            Effect.map((response) => ({ ok: true as const, account, response })),
            Effect.catchTags({
              ClaudeCloudError: (error) => Effect.succeed({ ok: false as const, account, error }),
            }),
          ),
        { concurrency: "unbounded" },
      );

      const problems: Array<ClaudeCloudAccountProblemNote> = [];
      const mergedById = new Map<string, ClaudeCloudRemoteSession>();
      const seenRemoteIds = new Set<string>();

      for (const result of perAccountResults) {
        if (!result.ok) {
          problems.push({
            instanceId: result.account.instanceId,
            detail: result.error.message,
          });
          continue;
        }
        for (const raw of result.response.data) {
          if (raw.environment_kind === "bridge") continue;
          const mapped = mapRemoteSession({
            raw,
            instanceId: result.account.instanceId,
            tracked: trackedById.get(raw.id) ?? null,
          });
          if (mapped === null) continue;
          seenRemoteIds.add(mapped.id);
          yield* rememberSessionInstance(mapped.id, result.account.instanceId);
          // It is a chat of its own here.
          if (claudeCloudThreadOf(mapped.id) !== undefined) {
            yield* noticeClaudeCloudSession(mapped);
            continue;
          }
          if (!includeArchived && mapped.state === "archived") continue;
          if (!mergedById.has(mapped.id)) {
            mergedById.set(mapped.id, mapped);
          }
        }
      }

      for (const tracked of trackedList) {
        if (seenRemoteIds.has(tracked.id) || mergedById.has(tracked.id)) continue;
        if (claudeCloudThreadOf(tracked.id) !== undefined) continue;
        mergedById.set(tracked.id, trackedFallbackSession(tracked));
      }

      const sessions = sortSessionsNewestFirst([...mergedById.values()]);
      return { sessions, problems } satisfies ClaudeCloudRemoteSessionsResponse;
    },
  );

  const resolveSessionWithRaw = Effect.fn("ClaudeCloudSessionsApi.resolveSessionWithRaw")(
    function* (sessionId: string, requestedInstanceId?: ProviderInstanceId) {
      const { candidates, tracked } = yield* resolveAccountCandidates(
        sessionId,
        requestedInstanceId,
      );
      let lastNotFound: ClaudeCloudService.ClaudeCloudError | null = null;
      for (const account of candidates) {
        const outcome = yield* fetchRawSession(account, sessionId).pipe(Effect.result);
        if (outcome._tag === "Success") {
          yield* rememberSessionInstance(sessionId, account.instanceId);
          return { account, raw: outcome.success, tracked };
        }
        if (outcome.failure.code === "not_found" && candidates.length > 1) {
          lastNotFound = outcome.failure;
          continue;
        }
        return yield* outcome.failure;
      }
      return yield* (
        lastNotFound ??
        new ClaudeCloudService.ClaudeCloudError({
          code: "not_found",
          message: "Cloud session was not found.",
        })
      );
    },
  );

  const getSession = Effect.fn("ClaudeCloudSessionsApi.getSession")(function* (input: {
    readonly sessionId: string;
    readonly instanceId?: ProviderInstanceId;
  }) {
    const id = yield* requireValidSessionId(input.sessionId);
    const { account, raw, tracked } = yield* resolveSessionWithRaw(id, input.instanceId);
    const mapped = mapRemoteSession({ raw, instanceId: account.instanceId, tracked });
    if (mapped === null) {
      return yield* fail("api_unavailable", "Claude sessions API returned an invalid session id.");
    }
    return mapped;
  });

  const listEventsAfter = Effect.fn("ClaudeCloudSessionsApi.listEventsAfter")(function* (input: {
    readonly sessionId: string;
    readonly afterId?: string | null;
    readonly instanceId?: ProviderInstanceId;
  }) {
    const id = yield* requireValidSessionId(input.sessionId);
    const { candidates } = yield* resolveAccountCandidates(id, input.instanceId);
    let lastNotFound: ClaudeCloudService.ClaudeCloudError | null = null;
    for (const account of candidates) {
      const outcome = yield* fetchEventsAfterForAccount(account, id, input.afterId ?? null).pipe(
        Effect.result,
      );
      if (outcome._tag === "Success") {
        yield* rememberSessionInstance(id, account.instanceId);
        return outcome.success;
      }
      if (outcome.failure.code === "not_found" && candidates.length > 1) {
        lastNotFound = outcome.failure;
        continue;
      }
      return yield* outcome.failure;
    }
    return yield* (
      lastNotFound ??
      new ClaudeCloudService.ClaudeCloudError({
        code: "not_found",
        message: "Cloud session was not found.",
      })
    );
  });

  const buildTranscriptResponse = (
    entry: TranscriptCacheEntry,
    sinceRev: number | undefined,
  ): ClaudeCloudTranscriptResponse => {
    const isFull =
      sinceRev === undefined || !Number.isInteger(sinceRev) || sinceRev < 0 || sinceRev > entry.rev;
    const turnItems = isFull
      ? [...entry.turnItems]
      : entry.turnItems.filter((item) => (entry.itemState.get(item.id)?.rev ?? 0) > sinceRev);
    return {
      session: entry.session,
      rev: entry.rev,
      full: isFull,
      turnItems,
      pendingRequest: entry.pendingRequest,
      canInterrupt: entry.session.state === "running" || entry.session.state === "needs_input",
    };
  };

  const refreshTranscriptEntry = Effect.fn("ClaudeCloudSessionsApi.refreshTranscriptEntry")(
    function* (
      id: string,
      existing: TranscriptCacheEntry | undefined,
      requestedInstanceId?: ProviderInstanceId,
    ) {
      const effectiveInstanceId = requestedInstanceId ?? existing?.instanceId;
      const { candidates, tracked } = yield* resolveAccountCandidates(id, effectiveInstanceId);

      const afterId = existing === undefined ? null : overlapCursor(existing.eventMarks);
      let account: ClaudeCloudService.ClaudeCloudAccountLaunch;
      let rawSession: RemoteSessionApi;
      let delta: ClaudeCloudSessionsApiEventsPage;

      if (candidates.length === 1) {
        account = candidates[0]!;
        [rawSession, delta] = yield* Effect.all(
          [fetchRawSession(account, id), fetchEventsAfterForAccount(account, id, afterId)],
          { concurrency: "unbounded" },
        );
        yield* rememberSessionInstance(id, account.instanceId);
      } else {
        const resolved = yield* resolveSessionWithRaw(id, effectiveInstanceId);
        account = resolved.account;
        rawSession = resolved.raw;
        delta = yield* fetchEventsAfterForAccount(account, id, afterId);
      }

      const seenEventUuids = new Set(existing?.seenEventUuids ?? []);
      const rawEvents = [...(existing?.rawEvents ?? [])];
      const eventMarks = [...(existing?.eventMarks ?? [])];
      let added = 0;
      for (const event of delta.events) {
        const uuid = eventUuid(event);
        if (uuid !== null) {
          if (seenEventUuids.has(uuid)) continue;
          seenEventUuids.add(uuid);
          const at = eventTimeMs(event);
          if (at !== null) eventMarks.push({ id: uuid, at });
        }
        if (isTranscriptNoise(event)) continue;
        insertByTime(rawEvents, event);
        added += 1;
      }
      eventMarks.sort((a, b) => a.at - b.at);

      const autoAnswerKey = autoAnswerKeyOf(tracked);
      const mappedTranscript =
        existing !== undefined && added === 0 && existing.autoAnswerKey === autoAnswerKey
          ? {
              turnItems: existing.turnItems,
              pendingRequest: existing.pendingRequest,
              activity: existing.activity,
              permissionMode: existing.permissionMode,
            }
          : mapEvents({
              sessionId: id,
              events: rawEvents,
              ...(tracked?.autoAnswers === undefined ? {} : { autoAnswers: tracked.autoAnswers }),
            });
      const prevItemState = existing?.itemState ?? new Map();
      let nextRev = existing?.rev ?? 0;
      const nextItemState = new Map<string, { readonly json: string; readonly rev: number }>();

      for (const item of mappedTranscript.turnItems) {
        const serialized = encodeUnknownJson(item);
        const prev = prevItemState.get(item.id);
        if (prev !== undefined && prev.json === serialized) {
          nextItemState.set(item.id, prev);
        } else {
          nextRev += 1;
          nextItemState.set(item.id, { json: serialized, rev: nextRev });
        }
      }

      const session = mapRemoteSession({
        raw: rawSession,
        instanceId: account.instanceId,
        tracked,
        transcriptActivity: mappedTranscript.activity,
        transcriptPermissionMode: mappedTranscript.permissionMode,
      });
      if (session === null) {
        return yield* fail(
          "api_unavailable",
          "Claude sessions API returned an invalid session id.",
        );
      }

      const entry: TranscriptCacheEntry = {
        sessionId: id,
        instanceId: account.instanceId,
        lastFetchedAt: yield* Clock.currentTimeMillis,
        eventMarks: trimMarks(eventMarks),
        rawEvents,
        seenEventUuids,
        session,
        rev: nextRev,
        itemState: nextItemState,
        turnItems: mappedTranscript.turnItems,
        pendingRequest: mappedTranscript.pendingRequest,
        activity: mappedTranscript.activity,
        permissionMode: mappedTranscript.permissionMode,
        autoAnswerKey,
      };
      yield* putTranscriptCache(entry);
      return entry;
    },
  );

  /** The cached transcript when younger than `maxAgeMs`, else one fresh read (shared in flight). */
  const loadEntry = Effect.fn("ClaudeCloudSessionsApi.loadEntry")(function* (
    id: string,
    instanceId: ProviderInstanceId | undefined,
    maxAgeMs: number,
  ) {
    const existing = yield* touchTranscriptCache(id);
    const now = yield* Clock.currentTimeMillis;

    if (
      existing !== undefined &&
      (instanceId === undefined || instanceId === existing.instanceId) &&
      now - existing.lastFetchedAt < maxAgeMs
    ) {
      return existing;
    }

    const active = inFlightFetches.get(id);
    if (active !== undefined) return yield* Deferred.await(active);

    const deferred = yield* Deferred.make<
      TranscriptCacheEntry,
      ClaudeCloudService.ClaudeCloudError
    >();
    inFlightFetches.set(id, deferred);

    // Runs in the service's scope: the caller that started it may go away while others wait.
    yield* refreshTranscriptEntry(id, existing, instanceId).pipe(
      Effect.onExit((exit) =>
        Effect.gen(function* () {
          if (inFlightFetches.get(id) === deferred) {
            inFlightFetches.delete(id);
          }
          yield* Deferred.done(deferred, exit);
        }),
      ),
      Effect.forkIn(serviceScope),
    );
    return yield* Deferred.await(deferred);
  });

  const getTranscript = Effect.fn("ClaudeCloudSessionsApi.getTranscript")(function* (input: {
    readonly sessionId: string;
    readonly sinceRev?: number;
    readonly instanceId?: ProviderInstanceId;
  }) {
    const id = yield* requireValidSessionId(input.sessionId);
    const entry = yield* loadEntry(id, input.instanceId, TRANSCRIPT_FETCH_MIN_INTERVAL_MS);
    const response = buildTranscriptResponse(entry, input.sinceRev);
    const pending = response.pendingRequest;
    if (pending?.kind !== "permission" || pending.requestId === undefined) return response;
    // The cached read may predate tracking; the tracked list is held in memory.
    const tracked = (yield* cloud.listSessions()).find((session) => session.id === id);
    if (tracked === undefined) return response;
    if (!(yield* willAutoAnswer(entry, tracked, pending.requestId))) return response;
    // Matter is answering it: answer now rather than on the watcher's next check, and show no
    // Deny/Allow banner meanwhile. The journal line replaces it once the answer is in.
    yield* autoAnswer(tracked).pipe(Effect.ignore, Effect.forkIn(serviceScope));
    return { ...response, pendingRequest: null };
  });

  const openPrompt = Effect.fn("ClaudeCloudSessionsApi.openPrompt")(function* (input: {
    readonly sessionId: string;
    readonly instanceId?: ProviderInstanceId;
  }) {
    const id = yield* requireValidSessionId(input.sessionId);
    return (yield* loadEntry(id, input.instanceId, OPEN_PROMPT_MAX_AGE_MS)).pendingRequest;
  });

  /** The next transcript read goes to the API, so a write shows on the following poll. */
  const markTranscriptStale = (id: string) =>
    Ref.update(transcriptCache, (current) => {
      const entry = current.get(id);
      if (entry === undefined) return current;
      return new Map(current).set(id, { ...entry, lastFetchedAt: 0 });
    });

  /** The account that reads the session: writes go to its owner, never to another sign-in. */
  const ownerOf = Effect.fn("ClaudeCloudSessionsApi.ownerOf")(function* (
    sessionRef: string,
    instanceId: ProviderInstanceId | undefined,
  ) {
    const id = yield* requireValidSessionId(sessionRef);
    const { account, raw } = yield* resolveSessionWithRaw(id, instanceId);
    return { id, account, raw };
  });

  const postEvents = Effect.fn("ClaudeCloudSessionsApi.postEvents")(function* (
    account: ClaudeCloudService.ClaudeCloudAccountLaunch,
    id: string,
    events: ReadonlyArray<unknown>,
  ) {
    yield* apiPost(
      account,
      `/v1/code/sessions/${encodeURIComponent(claudeCloudCodeSessionId(id))}/events`,
      { events: events.map((payload) => ({ payload })) },
    );
    yield* markTranscriptStale(id);
  });

  const postSessionEvents = Effect.fn("ClaudeCloudSessionsApi.postSessionEvents")(
    function* (input: {
      readonly sessionId: string;
      readonly instanceId?: ProviderInstanceId;
      readonly events: ReadonlyArray<Record<string, unknown>>;
    }) {
      const { id, account } = yield* ownerOf(input.sessionId, input.instanceId);
      yield* postEvents(account, id, input.events);
    },
  );

  const interruptSession = Effect.fn("ClaudeCloudSessionsApi.interruptSession")(function* (
    input: ClaudeCloudInterruptRequest,
  ) {
    const { id, account } = yield* ownerOf(input.sessionId, input.instanceId);
    yield* postEvents(account, id, [
      interruptEvent({ requestId: SecureRandom.uuidV4Unsafe(), uuid: SecureRandom.uuidV4Unsafe() }),
    ]);
  });

  const respondToRequest = Effect.fn("ClaudeCloudSessionsApi.respondToRequest")(function* (
    input: ClaudeCloudRespondRequest,
    options?: { readonly narrow?: boolean },
  ) {
    const id = yield* requireValidSessionId(input.sessionId);
    // Always a fresh read: the prompt may have been answered on claude.ai a moment ago.
    const entry = yield* loadEntry(id, input.instanceId, 0);
    const request = findOpenToolRequest(entry.rawEvents, input.requestId);
    if (request === null) {
      return yield* fail("not_found", "This request was already answered or withdrawn.");
    }
    const result = permissionResult(request, { ...input, narrow: options?.narrow === true });
    if (result === "no_always_allow") {
      return yield* fail(
        "invalid_request",
        options?.narrow === true
          ? "This request offers no narrow rule to always allow; allow it once instead."
          : "This request offers no rule to always allow.",
      );
    }
    if (result === "answers_required") {
      return yield* fail("invalid_request", "Pick an answer for each question first.");
    }
    const account = yield* accountFor(entry.instanceId);
    yield* postEvents(account, id, [
      controlResponseEvent({
        requestId: input.requestId,
        result,
        uuid: SecureRandom.uuidV4Unsafe(),
      }),
    ]);
  });

  const setPermissionMode = Effect.fn("ClaudeCloudSessionsApi.setPermissionMode")(function* (
    input: ClaudeCloudSetPermissionRequest,
  ) {
    const { id, account } = yield* ownerOf(input.sessionId, input.instanceId);
    const fullAccess = input.permissionLevel === "auto" && input.fullAccess === true;
    yield* postEvents(account, id, [
      setPermissionModeEvent({
        mode: CLAUDE_CLOUD_SESSION_PERMISSION_MODE[input.permissionLevel],
        requestId: SecureRandom.uuidV4Unsafe(),
        uuid: SecureRandom.uuidV4Unsafe(),
      }),
    ]);
    // Only once the session took the mode, so a failed change never widens what Matter allows.
    yield* cloud.updateTrackedSession(id, (session) =>
      fullAccess === (session.fullAccess === true)
        ? session
        : fullAccess
          ? { ...session, fullAccess: true }
          : (({ fullAccess: _dropped, ...rest }) => rest)(session),
    );
  });

  const setArchived = Effect.fn("ClaudeCloudSessionsApi.setArchived")(function* (
    input: ClaudeCloudArchiveRequest,
  ) {
    const { id, account } = yield* ownerOf(input.sessionId, input.instanceId);
    yield* apiPost(
      account,
      `/v1/code/sessions/${encodeURIComponent(claudeCloudCodeSessionId(id))}/${input.archived ? "archive" : "unarchive"}`,
      {},
      { conflictOk: true },
    );
    yield* markTranscriptStale(id);
    // Whoever archives it is done with the run; a report still queued in its chat is stale.
    if (input.archived) yield* cloud.withdrawQueuedReports(id);
  });

  const renameSession = Effect.fn("ClaudeCloudSessionsApi.renameSession")(function* (
    input: ClaudeCloudRenameRequest,
  ) {
    const { id, account } = yield* ownerOf(input.sessionId, input.instanceId);
    // The CLI's own title update; the `/v1/code/` paths have no rename.
    yield* apiPost(
      account,
      `/v1/sessions/${encodeURIComponent(id)}`,
      { title: input.title },
      { method: "PATCH" },
    );
    yield* cloud.updateTrackedSession(id, (session) => ({ ...session, title: input.title }));
    yield* markTranscriptStale(id);
  });

  const configureSession = Effect.fn("ClaudeCloudSessionsApi.configureSession")(function* (input: {
    readonly sessionId: string;
    readonly instanceId?: ProviderInstanceId;
    readonly model?: string;
    readonly effort?: ClaudeCloudEffort;
  }) {
    if (input.model === undefined && input.effort === undefined) return;
    const { id, account } = yield* ownerOf(input.sessionId, input.instanceId);
    yield* postEvents(account, id, [
      ...(input.model === undefined
        ? []
        : [
            setModelEvent({
              model: input.model,
              requestId: SecureRandom.uuidV4Unsafe(),
              uuid: SecureRandom.uuidV4Unsafe(),
            }),
          ]),
      ...(input.effort === undefined
        ? []
        : [
            applyEffortEvent({
              effort: input.effort,
              requestId: SecureRandom.uuidV4Unsafe(),
              uuid: SecureRandom.uuidV4Unsafe(),
            }),
          ]),
    ]);
  });

  // Request ids posted from this process; the journal on disk covers restarts.
  const autoAnswering = new Set<string>();
  // Failed posts per request: how many, and when the next try may run.
  const autoAnswerFailures = new Map<
    string,
    { readonly count: number; readonly retryAt: number }
  >();
  // One answer pass per session at a time, so the page and the watcher never post twice.
  const autoAnswerLocks = new Map<string, Semaphore.Semaphore>();
  const lockFor = (id: string) => {
    const existing = autoAnswerLocks.get(id);
    if (existing !== undefined) return existing;
    const created = Semaphore.makeUnsafe(1);
    autoAnswerLocks.set(id, created);
    dropOldest(autoAnswerLocks, REMEMBERED_MAX);
    return created;
  };

  const dueForAnswer = (
    entry: TranscriptCacheEntry,
    tracked: TrackedClaudeCloudSession,
    now: number,
  ) => {
    const journaled = new Set(tracked.autoAnswers?.map((answer) => answer.requestId));
    return openToolRequests(entry.rawEvents).filter(({ requestId, request }) => {
      const key = `${entry.sessionId}:${requestId}`;
      const failure = autoAnswerFailures.get(key);
      return (
        isAutoAllowable(request, entry.session.branch) &&
        !journaled.has(requestId) &&
        !autoAnswering.has(key) &&
        (failure === undefined ||
          (failure.count <= AUTO_ANSWER_RETRY_MS.length && now >= failure.retryAt))
      );
    });
  };

  /** Whether Matter is answering this prompt right now: allowed, in the sandbox, never failed. */
  const willAutoAnswer = Effect.fn("ClaudeCloudSessionsApi.willAutoAnswer")(function* (
    entry: TranscriptCacheEntry,
    tracked: TrackedClaudeCloudSession,
    requestId: string,
  ) {
    const { enabled, settings } = yield* cloud.currentSettings;
    if (!enabled || !claudeCloudAllowsPromptsFor(settings, tracked)) return false;
    if (autoAnswerFailures.has(`${entry.sessionId}:${requestId}`)) return false;
    const request = findOpenToolRequest(entry.rawEvents, requestId);
    return request !== null && isAutoAllowable(request, entry.session.branch);
  });

  const autoAnswer = Effect.fn("ClaudeCloudSessionsApi.autoAnswer")(function* (
    tracked: TrackedClaudeCloudSession,
  ) {
    const id = yield* requireValidSessionId(tracked.id);
    return yield* lockFor(id).withPermit(
      Effect.gen(function* () {
        const entry = yield* loadEntry(id, tracked.instanceId, 0);
        const { enabled, settings } = yield* cloud.currentSettings;
        const unchanged = {
          session: entry.session,
          pendingRequest: entry.pendingRequest,
          answered: [],
          failed: false,
        } satisfies ClaudeCloudAutoAnswerOutcome;
        if (!enabled || !claudeCloudAllowsPromptsFor(settings, tracked)) return unchanged;
        const now = yield* Clock.currentTimeMillis;
        const answers = dueForAnswer(entry, tracked, now).flatMap(({ requestId, request }) => {
          // Plain allow only: a session's own suggestion (`Bash(npm:*)`) could later let an
          // outward command through without anyone seeing it.
          const result = permissionResult(request, { decision: "allow" });
          return typeof result === "string" ? [] : [{ requestId, request, result }];
        });
        if (answers.length === 0) return unchanged;
        const keys = answers.map((answer) => `${id}:${answer.requestId}`);
        for (const key of keys) autoAnswering.add(key);
        dropOldest(autoAnswering, REMEMBERED_MAX);
        const posted = yield* accountFor(entry.instanceId).pipe(
          Effect.flatMap((account) =>
            postEvents(
              account,
              id,
              answers.map((answer) =>
                controlResponseEvent({
                  requestId: answer.requestId,
                  result: answer.result,
                  uuid: SecureRandom.uuidV4Unsafe(),
                }),
              ),
            ),
          ),
          // Cut off before anything was journaled: the next pass answers what is still open.
          Effect.onInterrupt(() =>
            Effect.sync(() => {
              for (const key of keys) autoAnswering.delete(key);
            }),
          ),
          Effect.result,
        );
        if (posted._tag === "Failure") {
          for (const key of keys) {
            autoAnswering.delete(key);
            const count = (autoAnswerFailures.get(key)?.count ?? 0) + 1;
            autoAnswerFailures.set(key, {
              count,
              retryAt: now + (AUTO_ANSWER_RETRY_MS[count - 1] ?? Number.POSITIVE_INFINITY),
            });
          }
          dropOldest(autoAnswerFailures, REMEMBERED_MAX);
          yield* Effect.logWarning("Matter couldn't allow a Claude Cloud permission prompt.", {
            sessionId: id,
            requestIds: answers.map((answer) => answer.requestId),
            error: posted.failure.message,
          });
          return { ...unchanged, failed: true } satisfies ClaudeCloudAutoAnswerOutcome;
        }
        for (const key of keys) autoAnswerFailures.delete(key);
        const at = DateTime.formatIso(DateTime.makeUnsafe(now));
        const answered = answers.map((answer): ClaudeCloudAutoAnswer => ({
          requestId: answer.requestId,
          tool: requestToolName(answer.request),
          decision: "allow",
          at,
        }));
        yield* cloud.updateTrackedSession(id, (session) => ({
          ...session,
          autoAnswers: [...(session.autoAnswers ?? []), ...answered].slice(
            -AUTO_ANSWER_JOURNAL_MAX,
          ),
        }));
        const left = entry.pendingRequest;
        return {
          session: entry.session,
          pendingRequest:
            left?.requestId !== undefined &&
            answered.some((answer) => answer.requestId === left.requestId)
              ? null
              : left,
          answered,
          failed: false,
        } satisfies ClaudeCloudAutoAnswerOutcome;
      }),
    );
  });

  const accountFor = Effect.fn("ClaudeCloudSessionsApi.accountFor")(function* (
    instanceId: ProviderInstanceId,
  ) {
    const accounts = yield* cloud.listClaudeAccounts();
    const account = accounts.find((entry) => entry.instanceId === instanceId);
    if (account === undefined || !account.account.ready) {
      return yield* fail(
        "account_not_ready",
        "The Claude account that reads this session isn't ready.",
      );
    }
    return account;
  });

  const knownInstanceId = Effect.fn("ClaudeCloudSessionsApi.knownInstanceId")(function* (
    sessionRef: string,
  ) {
    const id = parseClaudeCloudSessionRef(sessionRef) ?? sessionRef.trim();
    return (yield* Ref.get(knownInstances)).get(id);
  });

  return ClaudeCloudSessionsApi.of({
    listRemoteSessions,
    getSession,
    listEventsAfter,
    getTranscript,
    postSessionEvents,
    interruptSession,
    respondToRequest,
    setPermissionMode,
    setArchived,
    renameSession,
    configureSession,
    autoAnswer,
    openPrompt,
    knownInstanceId,
  });
});

const layer = Layer.effect(ClaudeCloudSessionsApi, make());

/**
 * The API with the add-on service and runner. One reference for the HTTP routes and /mcp, so
 * layer memoization shares one transcript cache between them.
 */
export const layerWithService = layer.pipe(
  Layer.provideMerge(ClaudeCloudService.layerWithRunner),
  Layer.provide(ClaudeCloudRunner.layer),
);
