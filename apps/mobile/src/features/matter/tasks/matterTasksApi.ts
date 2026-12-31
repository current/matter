import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { executeMatterEnvironmentRequest } from "@t3tools/client-runtime/matter-voice-http";
import type {
  MatterTaskCreateRequest,
  MatterTaskUpdateRequest,
} from "@t3tools/contracts/matterTasks";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { fetch as expoFetch } from "expo/fetch";

import { connectionAtomRuntime } from "../../../connection/runtime";
import { appAtomRegistry } from "../../../state/atom-registry";
import {
  decodeTaskList,
  decodeTaskReply,
  MatterTasksUnreachable,
  notJsonTasksReply,
  taskErrorCode,
  tasksApiError,
} from "./matterTasksWire";

const TASKS_PATH = "/api/mattr/tasks";
const TIMEOUT_MS = 15_000;

/**
 * Matter's `/api/mattr/tasks` routes sit outside the contract's HTTP groups, so they go through
 * the shared authorized request path (Bearer, cookie, DPoP) with a plain fetch for the JSON.
 */
export function createMatterTasksApi(prepared: PreparedConnection) {
  const send = (input: {
    readonly method: "GET" | "POST" | "PATCH" | "DELETE";
    readonly path: string;
    readonly body?: unknown;
  }): Promise<unknown> => {
    const body = input.body === undefined ? undefined : JSON.stringify(input.body);
    return Effect.runPromise(
      AtomRegistry.getResult(appAtomRegistry, connectionAtomRuntime).pipe(
        Effect.flatMap((context) =>
          executeMatterEnvironmentRequest<Response, MatterTasksUnreachable>({
            prepared,
            method: input.method,
            path: input.path,
            timeoutMs: TIMEOUT_MS,
            isUnauthorizedResponse: (response) => response.status === 401,
            send: ({ url, headers }) =>
              Effect.tryPromise({
                try: (signal) =>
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
                      ...(body === undefined ? {} : { "content-type": "application/json" }),
                      accept: "application/json",
                    },
                    signal,
                    ...(body === undefined ? {} : { body }),
                  }) as unknown as Promise<Response>,
                catch: (cause) => new MatterTasksUnreachable({ cause }),
              }),
          }).pipe(
            Effect.provideService(FetchHttpClient.Fetch, (url, options) =>
              expoFetch(url, { ...options, redirect: "error" }),
            ),
            Effect.provide(context),
          ),
        ),
        // A typed HTTP failure travels as a value so callers see it, not a fiber wrapper.
        Effect.flatMap((response) =>
          Effect.tryPromise({
            try: async () => {
              const body: unknown = await response.json().catch(() => null);
              if (!response.ok) {
                return { failure: tasksApiError(response.status, taskErrorCode(body)) };
              }
              // Every tasks route answers JSON; anything else is a server without them.
              return body === null ? { failure: notJsonTasksReply(response.status) } : { body };
            },
            catch: (cause) => new MatterTasksUnreachable({ cause }),
          }),
        ),
      ),
    ).then((result) => {
      if ("failure" in result) throw result.failure;
      return result.body;
    });
  };

  const taskPath = (id: string) => `${TASKS_PATH}/${encodeURIComponent(id)}`;

  return {
    list: async () => decodeTaskList(await send({ method: "GET", path: TASKS_PATH })),
    create: async (input: MatterTaskCreateRequest) =>
      decodeTaskReply(await send({ method: "POST", path: TASKS_PATH, body: input })),
    update: async (id: string, patch: MatterTaskUpdateRequest) =>
      decodeTaskReply(await send({ method: "PATCH", path: taskPath(id), body: patch })),
    remove: async (id: string) => {
      await send({ method: "DELETE", path: taskPath(id) });
    },
  };
}
