import type { EnvironmentId } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";

let open: { hostId?: EnvironmentId } | null = null;
const listeners = new Set<() => void>();

export function setMatterNewBotOpen(next: boolean, hostId?: EnvironmentId) {
  open = next ? (hostId ? { hostId } : {}) : null;
  for (const listener of listeners) listener();
}

/** Opens the New bot sheet from anywhere (palette, Crew). */
export function openMatterNewBot() {
  setMatterNewBotOpen(true);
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
