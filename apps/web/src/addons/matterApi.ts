import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { type M, mSource, msg } from "gt-react";

import { usePreparedConnection } from "../state/session";
import { usePrimaryEnvironmentId } from "../state/environments";

/** Where the primary environment's `/api/mattr/*` routes live, and how to authenticate. */
export interface MatterApiConfig {
  readonly baseUrl: string;
  readonly headers: Readonly<Record<string, string>>;
}

/** The primary environment's by default; pass one to reach the server a thread lives on. */
export function useMatterApiConfig(
  forEnvironmentId?: EnvironmentId | null,
): MatterApiConfig | null {
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const environmentId = forEnvironmentId ?? primaryEnvironmentId;
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  return prepared ? matterApiConfigFor(prepared) : null;
}

/**
 * Connections whose token is bound to a proof of possession (DPoP, a machine reached through
 * Matter Connect), by their config. The server refuses that token as a plain Bearer, so their
 * requests go through the shared authorized request path, which signs each one.
 */
const proofBound = new WeakMap<MatterApiConfig, PreparedConnection>();

// A reused origin must never rebind an existing config to another machine's proof signer.
const configs = new WeakMap<PreparedConnection, MatterApiConfig>();

export function matterApiConfigFor(
  prepared: PreparedConnection,
  fallbackOrigin = typeof window !== "undefined" ? window.location.origin : "",
): MatterApiConfig {
  const rawBase = prepared.httpBaseUrl?.trim();
  const baseUrl =
    rawBase && rawBase.length > 0
      ? rawBase.replace(/\/+$/, "")
      : fallbackOrigin.replace(/\/+$/, "");
  const known = configs.get(prepared);
  if (known && known.baseUrl === baseUrl) return known;
  const authorization = prepared.httpAuthorization;
  // A proof-bound token gets no header here: the server refuses it as a Bearer, and a caller
  // that skipped `matterApiFetch` must not send it as one.
  const config: MatterApiConfig = {
    baseUrl,
    headers:
      authorization?._tag === "Bearer" ? { authorization: `Bearer ${authorization.token}` } : {},
  };
  if (authorization?._tag === "Dpop") proofBound.set(config, prepared);
  configs.set(prepared, config);
  return config;
}

export function isProofBoundMatterApiConfig(config: MatterApiConfig): boolean {
  return proofBound.has(config);
}

/**
 * Packaged servers answer CORS with a non-credentialed `*`, so a credentialed cross-origin fetch
 * (the desktop renderer at t3code://app) fails preflight. Only cookie auth needs credentials.
 */
function matterFetchCredentials(headers: Readonly<Record<string, string>>): RequestCredentials {
  return Object.keys(headers).some((key) => key.toLowerCase() === "authorization")
    ? "omit"
    : "include";
}

export function toMatterFetchBody(
  body: string | Blob | Uint8Array | undefined,
): BodyInit | undefined {
  if (body === undefined) return undefined;
  if (body instanceof Uint8Array) {
    return body.buffer instanceof ArrayBuffer
      ? (body as Uint8Array<ArrayBuffer>)
      : new Uint8Array(body);
  }
  return body;
}

export class MatterApiError extends Schema.TaggedError<MatterApiError>()("MatterApiError", {
  status: Schema.Number,
  code: Schema.String,
  detail: Schema.UndefinedOr(Schema.String),
  message: Schema.String,
  /** The error's whole JSON body, for the errors that say more than a code and a detail. */
  body: Schema.optional(Schema.Unknown),
}) {}

export interface MatterApiFetchInit {
  readonly method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** Request headers besides the authorization, which this adds. */
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string | Blob | Uint8Array;
  readonly signal?: AbortSignal;
  /** How long the server may take to answer (its headers); the body is read outside this. */
  readonly answerWithinMs?: number;
  readonly fetchImpl?: typeof fetch | undefined;
}

/**
 * A request to an `/api/mattr/*` route with the connection's authorization, whatever its kind:
 * a cookie or a Bearer token goes out as it is; a proof-bound token is signed for this request
 * and renewed once if the server rejects it. The caller reads the response (JSON, a stream, a file).
 */
export async function matterApiFetch(
  config: MatterApiConfig,
  path: string,
  init: MatterApiFetchInit = {},
): Promise<Response> {
  const prepared = proofBound.get(config);
  if (prepared !== undefined) {
    // Loaded only for such a connection: every other caller keeps to a plain fetch.
    const { fetchWithProof } = await import("./matterProofFetch");
    return fetchWithProof(prepared, path, init);
  }
  // A server that never answers is given up on; one that has answered is read at its own pace.
  const deadline = init.answerWithinMs === undefined ? null : new AbortController();
  const timer =
    deadline &&
    setTimeout(
      () => deadline.abort(new DOMException("The request timed out.", "TimeoutError")),
      init.answerWithinMs,
    );
  const signals = [init.signal, deadline?.signal].filter((signal) => signal !== undefined);
  const fetchFn = init.fetchImpl ?? fetch;
  const baseUrl = config.baseUrl.replace(/\/+$/, "");
  const body = toMatterFetchBody(init.body);
  try {
    return await fetchFn(`${baseUrl}${path}`, {
      method: init.method ?? "GET",
      headers: { ...config.headers, ...init.headers },
      credentials: matterFetchCredentials(config.headers),
      ...(body === undefined ? {} : { body }),
      ...(signals.length > 0 ? { signal: AbortSignal.any(signals) } : {}),
    });
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

export const DEFAULT_MATTER_API_TIMEOUT_MS = 15_000;

export async function matterApiRequest<A>(
  config: MatterApiConfig,
  path: string,
  init: {
    readonly method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
    readonly body?: unknown;
    readonly signal?: AbortSignal;
    readonly answerWithinMs?: number;
  } = {},
): Promise<A> {
  const response = await matterApiFetch(config, path, {
    method: init.method ?? "GET",
    answerWithinMs: init.answerWithinMs ?? DEFAULT_MATTER_API_TIMEOUT_MS,
    ...(init.body === undefined
      ? {}
      : { headers: { "content-type": "application/json" }, body: JSON.stringify(init.body) }),
    ...(init.signal ? { signal: init.signal } : {}),
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as {
      readonly error?: unknown;
      readonly detail?: unknown;
    } | null;
    const code = typeof body?.error === "string" ? body.error : `http_${response.status}`;
    const detail = typeof body?.detail === "string" ? body.detail : undefined;
    throw new MatterApiError({
      status: response.status,
      code,
      detail,
      message: detail ? `${code}: ${detail}` : code,
      body,
    });
  }
  return (await response.json()) as A;
}

const isMatterApiError = Schema.is(MatterApiError);
const DISK_FULL_PATTERN = /\b(ENOSPC|SQLITE_FULL)\b|no space left on device|disk is full/i;
const NETWORK_ERROR_PATTERN = /failed to fetch|networkerror|load failed|fetch failed/i;
const RAW_HTTP_CODE_PATTERN = /^http_\d+$/i;

const MSG_DISK_FULL = msg(
  "This computer is out of disk space. Free space or remove unused worktrees in Settings > Maintenance, then try again.",
);
const MSG_TIMEOUT = msg("This computer took too long to answer. It may be asleep or offline.");
const MSG_NETWORK = msg("Could not reach this computer. It may be asleep or offline.");
const MSG_FORBIDDEN = msg("You do not have permission for this action on this computer.");
const MSG_OLDER_SERVER = msg("Update Matter on this computer to use this feature.");
const MSG_NOT_FOUND = msg("This item is no longer available.");
const MSG_DISABLED = msg("This feature is turned off on this computer.");
const MSG_CONFLICT = msg("Something changed before your update finished. Refresh and try again.");
const MSG_UNAVAILABLE = msg(
  "This computer is unavailable right now. It may be asleep or restarting.",
);
const MSG_SERVER_ERROR = msg("Something went wrong on this computer. Try again.");
const MSG_GENERIC = msg("Something went wrong. Try again.");

/** True when an error indicates the host ran out of disk space. */
export function isMatterDiskFullError(error: unknown): boolean {
  if (isMatterApiError(error)) {
    return DISK_FULL_PATTERN.test(error.detail ?? "") || DISK_FULL_PATTERN.test(error.message);
  }
  return error instanceof Error && DISK_FULL_PATTERN.test(error.message);
}

/** Formats `/api/mattr/*` failures into plain-language copy without leaking raw HTTP or fetch errors. */
export function formatMatterApiError(error: unknown, resolve: M = mSource): string {
  if (isMatterDiskFullError(error)) return resolve(MSG_DISK_FULL);
  if (
    error instanceof DOMException &&
    (error.name === "TimeoutError" || error.name === "AbortError")
  ) {
    return resolve(MSG_TIMEOUT);
  }
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
    return resolve(MSG_TIMEOUT);
  }
  if (isMatterApiError(error)) {
    const detail = error.detail?.trim();
    if (detail && !RAW_HTTP_CODE_PATTERN.test(detail)) return detail;
    if (
      error.status === 401 ||
      error.status === 403 ||
      error.code === "forbidden" ||
      error.code === "unauthorized"
    ) {
      return resolve(MSG_FORBIDDEN);
    }
    if (error.code === "disabled" || error.code === "provider_disabled") {
      return resolve(MSG_DISABLED);
    }
    if (error.status === 404) {
      return resolve(RAW_HTTP_CODE_PATTERN.test(error.code) ? MSG_OLDER_SERVER : MSG_NOT_FOUND);
    }
    if (error.status === 409 || error.code === "conflict") {
      return resolve(MSG_CONFLICT);
    }
    if (error.status === 502 || error.status === 503 || error.status === 504) {
      return resolve(MSG_UNAVAILABLE);
    }
    if (error.status >= 500 || RAW_HTTP_CODE_PATTERN.test(error.code)) {
      return resolve(MSG_SERVER_ERROR);
    }
    const text = error.message.trim();
    return text && !RAW_HTTP_CODE_PATTERN.test(text) ? text : resolve(MSG_GENERIC);
  }
  if (
    error instanceof TypeError ||
    (error instanceof Error && NETWORK_ERROR_PATTERN.test(error.message))
  ) {
    return resolve(MSG_NETWORK);
  }
  if (error instanceof Error) {
    const text = error.message.trim();
    return text ? text : resolve(MSG_GENERIC);
  }
  return resolve(MSG_GENERIC);
}
