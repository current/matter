import { linkedChatsWarning } from "@t3tools/client-runtime/matter/linked-chats";
import { executeMatterEnvironmentRequest } from "@t3tools/client-runtime/matter-voice-http";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { connectionAtomRuntime } from "../../connection/runtime.ts";
import { m } from "../../i18n/messages.ts";
import { platformFetch } from "../../platform/globals.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { environmentSession } from "../../state/server.ts";

class LinkedChatsError extends Schema.TaggedError<LinkedChatsError>()("LinkedChatsError", {
  cause: Schema.Defect(),
}) {}

const read = (environmentId: EnvironmentId, path: string) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const prepared = yield* Effect.fromOption(
        appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(environmentId)),
      );
      const context = yield* AtomRegistry.getResult(appAtomRegistry, connectionAtomRuntime);
      const response = yield* executeMatterEnvironmentRequest<Response, LinkedChatsError>({
        prepared,
        method: "GET",
        path,
        timeoutMs: 5_000,
        isUnauthorizedResponse: (answer) => answer.status === 401,
        send: ({ url, headers }) =>
          Effect.tryPromise({
            // oxlint-disable-next-line effecttsgo/global-fetch-in-effect -- Nitro UI's own fetch, as the connection runtime uses
            try: (signal) => platformFetch(url, { headers: { ...headers }, signal }),
            catch: (cause) => new LinkedChatsError({ cause }),
          }),
      }).pipe(Effect.provide(context));
      return yield* Effect.tryPromise({
        try: () => response.json() as Promise<unknown>,
        catch: (cause) => new LinkedChatsError({ cause }),
      });
    }),
  );

/** `message`, ending with a line when deleting the chats ends links shared from them. */
export async function withLinkedChatsWarning(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  message: string,
): Promise<string> {
  const warning = await linkedChatsWarning(threads, read, m);
  return warning === null ? message : `${message}\n\n${warning}`;
}
