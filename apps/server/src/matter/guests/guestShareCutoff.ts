import type { GuestShareCutoff, OrchestrationV2Run, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import type { ProjectionStoreV2 } from "../../orchestration-v2/ProjectionStore.ts";

export const LIVE_RUN_STATUSES = [
  "preparing",
  "starting",
  "running",
  "waiting",
] as const satisfies ReadonlyArray<OrchestrationV2Run["status"]>;

/**
 * The cutoff of a link made now. The orchestrator reads it while it holds the thread, where runs
 * are added, so no run falls between the read and the link.
 */
export const readGuestShareCutoff = Effect.fn("readGuestShareCutoff")(function* (
  projections: Pick<ProjectionStoreV2["Service"], "getThreadRecords">,
  threadId: ThreadId,
) {
  const { runs, subagents, providerThreads } = yield* projections.getThreadRecords(threadId, [
    "runs",
    "subagents",
    "providerThreads",
  ]);
  const openRunIds = runs
    .filter(
      (run) => run.status === "queued" || LIVE_RUN_STATUSES.some((status) => status === run.status),
    )
    .map((run) => run.id);
  const messages =
    openRunIds.length === 0
      ? []
      : (yield* projections.getThreadRecords(threadId, ["messages"], {
          messageRunIds: openRunIds,
          messageRoles: ["user"],
        })).messages;
  return {
    runOrdinal: runs.reduce((newest, run) => Math.max(newest, run.ordinal), 0),
    openRunIds,
    openMessageIds: messages.map((message) => message.id),
    openWork:
      openRunIds.length > 0 ||
      providerThreads.some((thread) => (thread.pendingBackgroundTasks ?? []).length > 0) ||
      subagents.some(
        (task) =>
          task.parked === true ||
          task.status === "pending" ||
          task.status === "running" ||
          task.status === "waiting",
      ),
  } satisfies GuestShareCutoff;
});
