import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";

import type { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";

/**
 * Whether a thread still runs in the session it is bound to. Another provider or account, or a
 * cleared conversation, takes it elsewhere, and what happens in the old session is no longer its.
 */
export const runsInClaudeCloudSession = Effect.fn("runsInClaudeCloudSession")(function* (
  threads: Pick<ThreadManagementService["Service"], "getThreadRecords">,
  bound: { readonly threadId: ThreadId; readonly nativeThreadId: string },
) {
  const { thread, providerThreads } = yield* threads.getThreadRecords(bound.threadId, [
    "providerThreads",
  ]);
  const active = providerThreads.find(({ id }) => id === thread.activeProviderThreadId);
  return (
    active?.providerInstanceId === thread.providerInstanceId &&
    active.nativeThreadRef?.nativeId === bound.nativeThreadId
  );
});
