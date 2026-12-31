import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useSyncExternalStore } from "react";

export interface MatterThreadRecapRequest {
  readonly threadRef: ScopedThreadRef;
  /** Chats the shell doesn't hold (cloud chats) pass their title in. */
  readonly title: string | null;
}

let open: MatterThreadRecapRequest | null = null;
const listeners = new Set<() => void>();
const setOpen = (next: MatterThreadRecapRequest | null) => {
  open = next;
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Opens the recap dialog for a thread; opening it is the request that makes a recap. */
export const openMatterThreadRecap = (threadRef: ScopedThreadRef, title: string | null = null) =>
  setOpen({ threadRef, title });
export const closeMatterThreadRecap = () => setOpen(null);

export function useMatterThreadRecapRequest() {
  return useSyncExternalStore(
    subscribe,
    () => open,
    () => null,
  );
}
