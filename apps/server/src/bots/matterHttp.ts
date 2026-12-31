import type { AuthEnvironmentScope } from "@t3tools/contracts/auth";
import type { EnvironmentScopeRequiredError } from "@t3tools/contracts/environmentConnectHttp";
import type {
  EnvironmentAuthInvalidError,
  EnvironmentInternalError,
} from "@t3tools/contracts/environmentHttp";
import * as ByteSize from "effect/ByteSize";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";
import type * as HttpServerError from "effect/http/HttpServerError";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerRespondable from "effect/http/HttpServerRespondable";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import {
  failEnvironmentAuthInvalid,
  failEnvironmentInternal,
  failEnvironmentScopeRequired,
} from "../auth/http.ts";

/** Shared plumbing for Matter's fork-only `/api/mattr/*` routes. */

const NO_STORE_HEADERS = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
} as const;

export const authenticate = Effect.fnUntraced(function* (
  scope: AuthEnvironmentScope,
  ...additional: AuthEnvironmentScope[]
) {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const serverAuth = yield* EnvironmentAuth.EnvironmentAuth;
  const session = yield* serverAuth.authenticateHttpRequest(request).pipe(
    Effect.catchIf(EnvironmentAuth.isServerAuthCredentialError, (error) =>
      failEnvironmentAuthInvalid(
        EnvironmentAuth.serverAuthCredentialReason(error),
        EnvironmentAuth.serverAuthDpopFailureReason(error),
      ),
    ),
    Effect.catchIf(EnvironmentAuth.isServerAuthInternalError, (error) =>
      failEnvironmentInternal("internal_error", error),
    ),
  );
  for (const required of [scope, ...additional]) {
    if (!session.scopes.includes(required)) return yield* failEnvironmentScopeRequired(required);
  }
  return session;
});

export const catchAuthErrors = <A, R>(
  effect: Effect.Effect<
    A,
    EnvironmentAuthInvalidError | EnvironmentInternalError | EnvironmentScopeRequiredError,
    R
  >,
) =>
  effect.pipe(
    Effect.catchTags({
      EnvironmentAuthInvalidError: HttpServerRespondable.toResponse,
      EnvironmentInternalError: HttpServerRespondable.toResponse,
      EnvironmentScopeRequiredError: HttpServerRespondable.toResponse,
    }),
  );

export const json = (body: unknown, status = 200) =>
  HttpServerResponse.jsonUnsafe(body, { status, headers: NO_STORE_HEADERS });

/** Holds the largest JSON a route accepts (an API description of a million characters). */
const DEFAULT_MAX_BODY_BYTES = 4 * 1024 * 1024;

const BODY_TOO_LARGE = json({ error: "body_too_large" }, 413);

/**
 * Reads a fork route's body within its `MaxBodySize`, or the default when it sets none. Past that
 * the 413 is thrown over the handler, which would take a failed read for a malformed body.
 */
export const readBody = Effect.fnUntraced(function* <A, R>(
  read: Effect.Effect<A, HttpServerError.HttpServerError, R>,
) {
  const limit = yield* HttpIncomingMessage.MaxBodySize;
  return yield* read.pipe(
    Effect.provideService(
      HttpIncomingMessage.MaxBodySize,
      limit ?? ByteSize.bytes(DEFAULT_MAX_BODY_BYTES),
    ),
    Effect.tapError(({ reason }) =>
      reason._tag === "RequestParseError" && reason.reason === "BodyTooLarge"
        ? Effect.die(BODY_TOO_LARGE)
        : Effect.void,
    ),
  );
});

/** The request body decoded, or null when it is missing or invalid. */
export const readJson = Effect.fnUntraced(function* <A>(
  decode: (raw: unknown) => Effect.Effect<A, Schema.SchemaError>,
) {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const raw = yield* readBody(request.json).pipe(Effect.option);
  if (raw._tag === "None") return null;
  const decoded = yield* decode(raw.value).pipe(Effect.option);
  return decoded._tag === "None" ? null : decoded.value;
});

export const readQuery = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const index = request.url.indexOf("?");
  return new URLSearchParams(index === -1 ? "" : request.url.slice(index + 1));
});

export const INVALID_REQUEST = json({ error: "invalid_request" }, 400);
