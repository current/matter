import {
  type OrchestratorMcpRequestWaiting,
  RuntimeRequestId,
  type ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { ownedThreadIds, requestWaitingIn } from "../matter/requestWaiting.ts";
import type * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import type { RemoteDelegation } from "./RemoteDelegation.ts";

/**
 * What a task delegated here from a linked environment waits on the user for, by the one rule
 * (`requestWaitingIn`): the task's thread or a chat it owns, else a task of its own on a further
 * machine, named by the chat that asks and its machine; `unknown` when one of those cannot be
 * said.
 */
export const taskRequestWaiting = Effect.fn("taskRequestWaiting")(function* (
  threads: ThreadManagement.ThreadManagementService["Service"],
  remoteDelegation: RemoteDelegation["Service"],
  taskThreadId: ThreadId,
) {
  const family = yield* Effect.flatten(threads.readShellSnapshot({ familyOf: taskThreadId }));
  const owned = ownedThreadIds(taskThreadId, family.threads);
  // Each request by the run that raised it; unreadable, the chats' summaries stand in.
  const requests = yield* threads
    .readPendingRequests([...owned])
    .pipe(Effect.orElseSucceed(() => undefined));
  const here = requestWaitingIn(taskThreadId, family.threads, {
    rootIsTask: true,
    ...(requests === undefined ? {} : { requests }),
  });
  if (here !== null) {
    return { requestWaiting: here satisfies OrchestratorMcpRequestWaiting, owned };
  }
  // Its own tasks on further machines ask there: no hop is taken for clear.
  const beyond = yield* remoteDelegation.requestsWaiting(owned);
  const requestWaiting: OrchestratorMcpRequestWaiting = beyond.waiting
    ? {
        // The chat that asks and the machine it is on, so Show opens that chat itself.
        kind: beyond.waiting.kind,
        requestId:
          beyond.waiting.requestId === null
            ? null
            : RuntimeRequestId.make(beyond.waiting.requestId),
        threadId: beyond.waiting.askingThreadId,
        environmentId: (beyond.waiting.asker ?? beyond.waiting).environmentId,
        label: (beyond.waiting.asker ?? beyond.waiting).label,
      }
    : beyond.verified
      ? null
      : { kind: "unknown", requestId: null, threadId: taskThreadId };
  return { requestWaiting, owned };
});
