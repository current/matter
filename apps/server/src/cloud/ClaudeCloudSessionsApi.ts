import {
  type ClaudeCloudAccountProblemNote,
  type ClaudeCloudArchiveRequest,
  type ClaudeCloudErrorCode,
  type ClaudeCloudRemoteSession,
  type ClaudeCloudRemoteSessionsResponse,
  type ClaudeCloudRenameRequest,
  type ClaudeCloudSessionState,
  type TrackedClaudeCloudSession,
  ClaudeCloudSessionId,
  claudeCloudSessionUrl,
  parseClaudeCloudPermissionMode,
  parseClaudeCloudSessionRef,
} from "@t3tools/contracts/matterClaudeCloud";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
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
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import {
  claudeAccountConfigPath,
  readClaudeOrganizationId,
} from "../provider/claudeResetCredits.ts";
import * as ClaudeCloudRunner from "./ClaudeCloudRunner.ts";
import * as ClaudeCloudService from "./ClaudeCloudService.ts";
import { claudeCloudCodeSessionId } from "./claudeCloudControl.ts";
import {
  claudeCloudThreadOf,
  noticeClaudeCloudSession,
} from "./threads/claudeCloudThreadBackend.ts";

const API_BASE = "https://api.anthropic.com";
const UPLOAD_TIMEOUT_MS = 60_000;

/** A file a message names in its `file_attachments`; the session downloads it. */
export interface ClaudeCloudUploadedFile {
  readonly file_uuid: string;
  readonly file_name: string;
  readonly file_size: number;
}
const UploadedFile = Schema.Struct({ file_uuid: Schema.String });
const ANTHROPIC_VERSION = "2023-06-01";
const ANTHROPIC_BETA = "ccr-byoc-2025-07-29";
const SESSIONS_LIST_LIMIT = 100;
const EVENTS_PAGE_LIMIT = 1000;
const MAX_EVENT_PAGES = 50;
const HTTP_TIMEOUT_MS = 20_000;
const KEYCHAIN_TIMEOUT_MS = 10_000;

export const CLAUDE_CLOUD_REFRESH_REQUIRED_DETAIL =
  "Claude's sign-in needs a refresh: run any Claude chat or `claude` once.";

const fail = (code: ClaudeCloudErrorCode, message: string) =>
  Effect.fail(new ClaudeCloudService.ClaudeCloudError({ code, message }));

/** Statuses that may read differently a moment later; any other 4xx is Claude's final word. */
const PASSING_STATUSES: ReadonlySet<number> = new Set([401, 408, 409, 425, 429]);
/** Final for a message, but about the account or a lock: what is owed is still tried again. */
const LIFTING_STATUSES: ReadonlySet<number> = new Set([402, 403, 423]);

const refusal = (status: number, message: string) =>
  status >= 400 && status < 500 && !PASSING_STATUSES.has(status)
    ? Effect.fail(
        new ClaudeCloudService.ClaudeCloudError({
          code: "invalid_request",
          message,
          ...(LIFTING_STATUSES.has(status) ? {} : { refused: true }),
        }),
      )
    : fail("api_unavailable", message);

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
  revision: Schema.optional(Schema.NullOr(Schema.String)),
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
}): ClaudeCloudSessionState {
  if (input.sessionStatus === "archived") return "archived";
  if (input.sessionStatus === "running" || input.sessionStatus === "pending") return "running";
  if (input.postTurnSummaryCategory === "need_input") return "needs_input";
  return "idle";
}

const mapRemoteSession = (input: {
  readonly raw: RemoteSessionApi;
  readonly instanceId: ProviderInstanceId;
  readonly tracked: TrackedClaudeCloudSession | null;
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
    }),
    unread: input.raw.unread === true,
    origin: nonEmpty(input.raw.origin),
    repository: extractRepository(input.raw),
    branch: extractBranch(input.raw, input.tracked),
    baseBranch:
      nonEmpty(input.raw.session_context?.sources?.[0]?.revision)?.replace(/^refs\/heads\//, "") ??
      null,
    model:
      nonEmpty(input.raw.configured_model) ??
      nonEmpty(input.raw.session_context?.model) ??
      nonEmpty(input.raw.external_metadata?.last_served_model),
    createdAt,
    updatedAt,
    summary: nonEmpty(summaryObj?.status_detail) ?? nonEmpty(summaryObj?.recent_action),
    needsAction: nonEmpty(summaryObj?.needs_action),
    contextUsage,
    permissionMode:
      parseClaudeCloudPermissionMode(input.raw.session_context?.permission_mode) ?? null,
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

/** More sessions than are ever watched at once. */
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

interface ClaudeCloudSessionsApiEventsPage {
  readonly events: ReadonlyArray<Record<string, unknown>>;
  readonly lastId: string | null;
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
    /** Posts events as the CLI does: a user message, a control request or a control response. */
    readonly postSessionEvents: (input: {
      readonly sessionId: string;
      readonly instanceId?: ProviderInstanceId;
      readonly events: ReadonlyArray<Record<string, unknown>>;
    }) => Effect.Effect<void, ClaudeCloudService.ClaudeCloudError>;
    readonly setArchived: (
      input: ClaudeCloudArchiveRequest,
    ) => Effect.Effect<void, ClaudeCloudService.ClaudeCloudError>;
    readonly uploadFile: (input: {
      readonly instanceId: ProviderInstanceId;
      readonly name: string;
      readonly bytes: Uint8Array;
    }) => Effect.Effect<ClaudeCloudUploadedFile, ClaudeCloudService.ClaudeCloudError>;
    /** Retitles a session where claude.ai and the CLI show it. */
    readonly renameSession: (
      input: ClaudeCloudRenameRequest,
    ) => Effect.Effect<void, ClaudeCloudService.ClaudeCloudError>;
  }
>()("t3/cloud/ClaudeCloudSessionsApi") {}

export const make = Effect.gen(function* () {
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

  const tokenCache = yield* Ref.make<ReadonlyMap<ProviderInstanceId, CachedCredentials>>(new Map());
  const knownInstances = yield* Ref.make<ReadonlyMap<string, ProviderInstanceId>>(new Map());
  const rememberSessionInstance = (sessionId: string, instanceId: ProviderInstanceId) =>
    Ref.update(knownInstances, (current) => {
      if (current.get(sessionId) === instanceId) return current;
      const next = new Map(current);
      next.set(sessionId, instanceId);
      dropOldest(next, REMEMBERED_MAX);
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
    // Another sign-in may have been stored since; a 403 can be the old one's.
    if (response.status === 401 || response.status === 403) {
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
      return yield* refusal(
        response.status,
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
      body instanceof FormData
        ? HttpClientRequest.bodyFormData(body)
        : HttpClientRequest.bodyJsonUnsafe(body),
    );
    return yield* httpClient.execute(request).pipe(
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
      Effect.timeout(
        Duration.millis(body instanceof FormData ? UPLOAD_TIMEOUT_MS : HTTP_TIMEOUT_MS),
      ),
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
    // Another sign-in may have been stored since; a 403 can be the old one's.
    if (response.status === 401 || response.status === 403) {
      const reloaded = yield* resolveCredentials(account, true);
      response = yield* executePost(reloaded, urlPath, body, options?.method);
      if (response.status === 401) {
        yield* evictToken(account.instanceId);
        return yield* fail("api_unavailable", CLAUDE_CLOUD_REFRESH_REQUIRED_DETAIL);
      }
    }
    if (response.status === 409 && options?.conflictOk === true) return response;
    if (response.status === 404) return yield* fail("not_found", "Cloud session was not found.");
    if (response.status < 200 || response.status >= 300) {
      const detail = yield* refusalDetail(response);
      return yield* refusal(
        response.status,
        `Claude sessions API refused the change (HTTP ${response.status}).${detail}`,
      );
    }
    return response;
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
            if (yield* noticeClaudeCloudSession(mapped)) continue;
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
  });

  /** Where the CLI itself uploads files with this sign-in; a message then names them by id. */
  const uploadFile = Effect.fn("ClaudeCloudSessionsApi.uploadFile")(function* (input: {
    readonly instanceId: ProviderInstanceId;
    readonly name: string;
    readonly bytes: Uint8Array;
  }) {
    const accounts = yield* cloud.listClaudeAccounts();
    const account = accounts.find((entry) => entry.instanceId === input.instanceId);
    if (account === undefined) return yield* fail("invalid_request", "This account is gone.");
    const form = new FormData();
    form.append("file", new Blob([Uint8Array.from(input.bytes)]), input.name);
    const response = yield* apiPost(account, "/api/oauth/file_upload", form);
    const { file_uuid } = yield* HttpClientResponse.schemaBodyJson(UploadedFile)(response).pipe(
      Effect.catch(() => fail("api_unavailable", "Claude didn't say where the file went.")),
    );
    return { file_uuid, file_name: input.name, file_size: input.bytes.byteLength };
  });

  return ClaudeCloudSessionsApi.of({
    listRemoteSessions,
    getSession,
    listEventsAfter,
    postSessionEvents,
    setArchived,
    renameSession,
    uploadFile,
  });
});

const layer = Layer.effect(ClaudeCloudSessionsApi, make);

/**
 * The API with the add-on service and runner.
 */
export const layerWithService = layer.pipe(
  Layer.provideMerge(ClaudeCloudService.layerWithRunner),
  Layer.provide(ClaudeCloudRunner.layer),
);
