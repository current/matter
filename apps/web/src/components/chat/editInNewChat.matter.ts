import type { ThreadStructure } from "@t3tools/client-runtime/state/shell";
import { canForkFromRun } from "@t3tools/client-runtime/state/thread-workflows";
import type { RunId } from "@t3tools/contracts";

/**
 * "Edit from here" where the provider can't take a conversation back, as in a Claude Cloud
 * session: the message opens for editing in a fork of everything before it. Maps each run a fork
 * can start from to its ordinal, the turn count that button passes. The first message has no run
 * before it, so it can't be edited this way.
 */
export function editInNewChatTurnCounts(
  projection: Pick<ThreadStructure, "runs"> | null,
): ReadonlyMap<RunId | null, number> {
  return new Map(
    projection?.runs.flatMap((run) => (canForkFromRun(run) ? [[run.id, run.ordinal]] : [])) ?? [],
  );
}
