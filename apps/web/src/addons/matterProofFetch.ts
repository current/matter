// oxlint-disable effecttsgo/global-fetch-in-effect -- A stream or a file is read off the browser's own Response, which HttpClient would buffer.
import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { executeMatterEnvironmentRequest } from "@t3tools/client-runtime/matter-voice-http";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { toMatterFetchBody, type MatterApiFetchInit } from "./matterApi";

/**
 * How long a request may take to answer. A Hang up can wait a minute for the provider to return
 * the call, then for its answer; a stream or a file is read after this, outside the deadline.
 */
const ANSWER_TIMEOUT_MS = 90_000;

class MatterProofFetchError extends Schema.TaggedError<MatterProofFetchError>()(
  "MatterProofFetchError",
  { message: Schema.String },
) {}

/**
 * The request, on the path every other environment call takes: the token's proof is signed for
 * this method and URL, and a token the server rejects is renewed once. Needs the connection
 * runtime's signer and relay authorization.
 */
const proofFetch = (prepared: PreparedConnection, path: string, init: MatterApiFetchInit) =>
  executeMatterEnvironmentRequest<Response, MatterProofFetchError>({
    prepared,
    method: init.method ?? "GET",
    path,
    timeoutMs: init.answerWithinMs ?? ANSWER_TIMEOUT_MS,
    isUnauthorizedResponse: (response) => response.status === 401,
    send: ({ url, headers }) =>
      Effect.tryPromise({
        // `gaveUp` aborts with the deadline above, so a request given up on isn't left open.
        try: (gaveUp) => {
          const body = toMatterFetchBody(init.body);
          return fetch(url, {
            method: init.method ?? "GET",
            // Credentials never follow a redirect to another host.
            redirect: "error",
            headers: {
              ...init.headers,
              ...(headers.authorization ? { authorization: headers.authorization } : {}),
              ...(headers.dpop ? { dpop: headers.dpop } : {}),
            },
            ...(body === undefined ? {} : { body }),
            signal: init.signal ? AbortSignal.any([init.signal, gaveUp]) : gaveUp,
          });
        },
        catch: (cause) => new MatterProofFetchError({ message: String(cause) }),
      }),
  });

/** `proofFetch` on the app's connection runtime. */
export function fetchWithProof(
  prepared: PreparedConnection,
  path: string,
  init: MatterApiFetchInit,
): Promise<Response> {
  return Effect.runPromise(
    AtomRegistry.getResult(appAtomRegistry, connectionAtomRuntime).pipe(
      Effect.flatMap((context) => proofFetch(prepared, path, init).pipe(Effect.provide(context))),
    ),
    init.signal ? { signal: init.signal } : undefined,
  );
}
