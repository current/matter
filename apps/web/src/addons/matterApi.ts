import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import type { EnvironmentId } from "@t3tools/contracts";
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

export function matterApiConfigFor(prepared: PreparedConnection): MatterApiConfig {
  const rawBase = prepared.httpBaseUrl?.trim();
  const baseUrl =
    rawBase && rawBase.length > 0 ? rawBase.replace(/\/+$/, "") : window.location.origin;
  const authorization = prepared.httpAuthorization;
  // A proof-bound token gets no header here: the server refuses it as a Bearer, and a caller
  // that skipped `matterApiFetch` must not send it as one.
  const config = internConfig(
    baseUrl,
    authorization?._tag === "Bearer" ? authorization.token : null,
  );
  if (authorization?._tag === "Dpop") proofBound.set(config, prepared);
  else proofBound.delete(config);
  return config;
}

/**
 * Packaged servers answer CORS with a non-credentialed `*`, so a credentialed cross-origin fetch
 * (the desktop renderer at t3code://app) fails preflight. Only cookie auth needs credentials.
 */
export function matterFetchCredentials(
  headers: Readonly<Record<string, string>>,
): RequestCredentials {
  return headers.authorization === undefined ? "include" : "omit";
}

const interned = new Map<string, MatterApiConfig>();

/** The same object while the connection is unchanged, so effects can depend on it. */
function internConfig(baseUrl: string, bearer: string | null): MatterApiConfig {
  const authorization = bearer === null ? undefined : `Bearer ${bearer}`;
  const known = interned.get(baseUrl);
  if (known !== undefined && known.headers.authorization === authorization) return known;
  const config = { baseUrl, headers: authorization === undefined ? {} : { authorization } };
  interned.set(baseUrl, config);
  return config;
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
  readonly body?: string;
  readonly signal?: AbortSignal;
  /** How long the server may take to answer (its headers); the body is read outside this. */
  readonly answerWithinMs?: number;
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
  const timer = deadline && setTimeout(() => deadline.abort(), init.answerWithinMs);
  const signals = [init.signal, deadline?.signal].filter((signal) => signal !== undefined);
  try {
    return await fetch(`${config.baseUrl}${path}`, {
      method: init.method ?? "GET",
      headers: { ...config.headers, ...init.headers },
      credentials: matterFetchCredentials(config.headers),
      ...(init.body === undefined ? {} : { body: init.body }),
      ...(signals.length > 0 ? { signal: AbortSignal.any(signals) } : {}),
    });
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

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
    ...(init.body === undefined
      ? {}
      : { headers: { "content-type": "application/json" }, body: JSON.stringify(init.body) }),
    ...(init.signal ? { signal: init.signal } : {}),
    ...(init.answerWithinMs === undefined ? {} : { answerWithinMs: init.answerWithinMs }),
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
