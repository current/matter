import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { executeMatterEnvironmentRequest } from "@t3tools/client-runtime/matter-voice-http";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { MatterThreadRecapResponse } from "@t3tools/contracts/matterThreadRecap";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { fetch as expoFetch } from "expo/fetch";

import { connectionAtomRuntime } from "../../../connection/runtime";
import { appAtomRegistry } from "../../../state/atom-registry";
import { parseMatterRecapResponse } from "./matterRecapResponse";

const RECAP_PATH = "/api/mattr/thread-recap";
const READ_TIMEOUT_MS = 15_000;
// Making a recap runs a model call on the server.
const MAKE_TIMEOUT_MS = 120_000;

class RecapRequestFailure extends Schema.TaggedError<RecapRequestFailure>()("RecapRequestFailure", {
  cause: Schema.optional(Schema.Defect()),
}) {}

/**
 * The recap route is a fork-only HTTP route, so it goes through the shared authorized request
 * path (Bearer, cookie, DPoP), on the thread's own environment.
 */
export function createMatterRecapApi(prepared: PreparedConnection) {
  const send = (input: {
    readonly method: "GET" | "POST";
    readonly path: string;
    readonly timeoutMs: number;
    readonly body?: string;
    readonly signal: AbortSignal;
  }): Promise<MatterThreadRecapResponse> =>
    Effect.runPromise(
      AtomRegistry.getResult(appAtomRegistry, connectionAtomRuntime).pipe(
        Effect.flatMap((context) =>
          executeMatterEnvironmentRequest<Response, RecapRequestFailure>({
            prepared,
            method: input.method,
            path: input.path,
            timeoutMs: input.timeoutMs,
            isUnauthorizedResponse: (response: Response) => response.status === 401,
            send: ({ url, headers }) =>
              Effect.tryPromise({
                try: (abort) =>
                  expoFetch(url, {
                    method: input.method,
                    redirect: "error",
                    // Cookie-authenticated environments carry their session in the cookie jar.
                    ...(prepared.httpAuthorization === null
                      ? { credentials: "include" as const }
                      : {}),
                    headers: {
                      ...(headers.authorization ? { authorization: headers.authorization } : {}),
                      ...(headers.dpop ? { dpop: headers.dpop } : {}),
                      ...(input.body === undefined ? {} : { "content-type": "application/json" }),
                      accept: "application/json",
                    },
                    signal: abort,
                    ...(input.body === undefined ? {} : { body: input.body }),
                  }) as unknown as Promise<Response>,
                catch: (cause) => new RecapRequestFailure({ cause }),
              }),
          }).pipe(
            Effect.flatMap((response) =>
              Effect.tryPromise({
                try: async () => ({ response, text: await response.text() }),
                catch: (cause) => new RecapRequestFailure({ cause }),
              }),
            ),
            Effect.provideService(FetchHttpClient.Fetch, (url, options) =>
              expoFetch(url as string, { ...options, redirect: "error" } as never),
            ),
            Effect.provide(context),
          ),
        ),
      ),
      { signal: input.signal },
    ).then(({ response, text }) => parseMatterRecapResponse(response, text));

  return {
    read: (threadId: ThreadId, signal: AbortSignal) =>
      send({
        method: "GET",
        path: `${RECAP_PATH}?threadId=${encodeURIComponent(threadId)}`,
        timeoutMs: READ_TIMEOUT_MS,
        signal,
      }),
    make: (threadId: ThreadId, signal: AbortSignal) =>
      send({
        method: "POST",
        path: RECAP_PATH,
        timeoutMs: MAKE_TIMEOUT_MS,
        body: JSON.stringify({ threadId }),
        signal,
      }),
  };
}
