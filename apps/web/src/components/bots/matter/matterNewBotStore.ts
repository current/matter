import type { EnvironmentId } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";

let open: { hostId?: EnvironmentId } | null = null;
const listeners = new Set<() => void>();

export function setMatterNewBotOpen(next: boolean, hostId?: EnvironmentId) {
  open = next ? (hostId ? { hostId } : {}) : null;
  for (const listener of listeners) listener();
}

export function useMatterNewBotOpen() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => open,
    () => null,
  );
}
