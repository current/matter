import { deadlineStore } from "@t3tools/client-runtime/clock";
import { useSyncExternalStore } from "react";

/** Flips once `deadlineMs` passes, like apps/mobile's useDeadlinePassed. */
export function useDeadlinePassed(deadlineMs: number | null): boolean {
  const store = deadlineStore(deadlineMs);
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}
