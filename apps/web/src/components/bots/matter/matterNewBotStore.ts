import { useSyncExternalStore } from "react";

let open = false;
const listeners = new Set<() => void>();

export function setMatterNewBotOpen(next: boolean) {
  open = next;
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
    () => false,
  );
}
