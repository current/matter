import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell, ThreadStructure } from "@t3tools/client-runtime/state/shell";
import { canForkFromRun } from "@t3tools/client-runtime/state/thread-workflows";
import type { RunId } from "@t3tools/contracts/baseSchemas";

import { type DraftId, useComposerDraftStore } from "../../composerDraftStore";
import type { NewThreadHandler } from "../../hooks/useHandleNewThread";

/**
 * "Edit from here" where the provider can't take a conversation back, as in a Claude Cloud
 * session: the message opens for editing in a fork of everything before it, and the first one in a
 * new chat. Maps each run a fork can start from to its ordinal, the turn count that button passes.
 */
export function editInNewChatTurnCounts(
  projection: Pick<ThreadStructure, "runs"> | null,
): ReadonlyMap<RunId | null, number> {
  return new Map<RunId | null, number>([
    [null, 0],
    ...(projection?.runs.flatMap((run): Array<[RunId, number]> =>
      canForkFromRun(run) ? [[run.id, run.ordinal]] : [],
    ) ?? []),
  ]);
}

/** A new chat set up as `thread` is, for its first message to be edited in. */
export async function openChatLike(
  thread: EnvironmentThreadShell,
  openNewThread: NewThreadHandler,
): Promise<DraftId | null> {
  const opened = await openNewThread(scopeProjectRef(thread.environmentId, thread.projectId));
  if (opened === null) return null;
  const { setModelSelection, setRuntimeMode } = useComposerDraftStore.getState();
  setModelSelection(opened.draftId, thread.modelSelection, {
    explicit: true,
    replaceOptions: true,
  });
  setRuntimeMode(opened.draftId, thread.runtimeMode);
  return opened.draftId;
}
