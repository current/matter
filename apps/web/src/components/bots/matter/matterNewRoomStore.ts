import type { EnvironmentId } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";

let open: EnvironmentId | null = null;
const listeners = new Set<() => void>();

export function setMatterNewRoomOpen(next: EnvironmentId | null) {
  open = next;
  for (const listener of listeners) listener();
}

/** Opens the New room sheet from anywhere (palette, Crew). */
export function openMatterNewRoom(host: EnvironmentId) {
  setMatterNewRoomOpen(host);
}

export function useMatterNewRoomOpen() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => open,
    () => null,
  );
}
