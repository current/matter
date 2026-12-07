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
  if (!prepared) return null;
  const rawBase = prepared.httpBaseUrl?.trim();
  const baseUrl =
    rawBase && rawBase.length > 0 ? rawBase.replace(/\/+$/, "") : window.location.origin;
  const authorization = prepared.httpAuthorization;
  const bearer =
    authorization?._tag === "Bearer"
      ? authorization.token
      : authorization?._tag === "Dpop"
        ? authorization.accessToken
        : null;
  return internConfig(baseUrl, bearer);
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

export async function matterApiRequest<A>(
  config: MatterApiConfig,
  path: string,
  init: {
    readonly method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
    readonly body?: unknown;
    readonly signal?: AbortSignal;
  } = {},
): Promise<A> {
  const response = await fetch(`${config.baseUrl}${path}`, {
    method: init.method ?? "GET",
    headers: {
      ...config.headers,
      ...(init.body === undefined ? {} : { "content-type": "application/json" }),
    },
    credentials: matterFetchCredentials(config.headers),
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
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
