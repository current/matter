import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useSyncExternalStore } from "react";

let open: EnvironmentId | null = null;
const listeners = new Set<() => void>();
const setOpen = (next: EnvironmentId | null) => {
  open = next;
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Opens the New room sheet from anywhere (palette, Crew). */
export const openMatterNewRoom = (host: EnvironmentId) => setOpen(host);
export const closeMatterNewRoom = () => setOpen(null);

export function useMatterNewRoomHost() {
  return useSyncExternalStore(
    subscribe,
    () => open,
    () => null,
  );
}
