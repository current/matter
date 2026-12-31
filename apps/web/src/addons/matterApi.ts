import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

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

/**
 * A read that gets no answer in this long is given up on, as on a proof-bound connection. A
 * write has no deadline here: it may still be working, and giving up on it would call it failed.
 */
export const MATTER_READ_TIMEOUT_MS = 90_000;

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
  const method = init.method ?? "GET";
  const answerWithinMs =
    init.answerWithinMs ?? (method === "GET" ? MATTER_READ_TIMEOUT_MS : undefined);
  const response = await matterApiFetch(config, path, {
    method,
    ...(answerWithinMs === undefined ? {} : { answerWithinMs }),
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
