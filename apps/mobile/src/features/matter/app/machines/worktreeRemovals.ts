import { createWorktreeRemovals } from "@t3tools/client-runtime/matter/worktree-space";
import { useSyncExternalStore } from "react";

/** Deletions go on, and their results stay, while the page that started them is closed. */
export const worktreeRemovals = createWorktreeRemovals({
  // The clock `useMachinesJson` stamps its reads with.
  now: () => performance.now(),
});

export const useWorktreeRemovals = (environmentId: string) =>
  useSyncExternalStore(worktreeRemovals.subscribe, () => worktreeRemovals.read(environmentId));

/** A `reloadKey` for the machines' lists that changes when a deletion has ended. */
export const useWorktreeRemovalChanges = () =>
  useSyncExternalStore(worktreeRemovals.subscribe, worktreeRemovals.changes);
