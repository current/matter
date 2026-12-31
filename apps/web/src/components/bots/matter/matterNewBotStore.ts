import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useSyncExternalStore } from "react";

import { preloadChunk } from "../../../lib/chunkReloadGuard";

/** Fetches the dialog's code while the pointer is still on its way to it. */
export function preloadMatterNewBot() {
  preloadChunk(() => import("./MatterNewBotDialog"));
}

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
