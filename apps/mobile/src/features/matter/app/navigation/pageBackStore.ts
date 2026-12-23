import { useSyncExternalStore } from "react";

let shown = false;
const listeners = new Set<() => void>();

/** Says whether the chat in Home's place leads its bar with Back (a subagent's, to its parent). */
export function setPageBack(next: boolean) {
  if (next === shown) return;
  shown = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Read where it matters, not in the shell, whose every render draws every page again. */
export function usePageBack(): boolean {
  return useSyncExternalStore(subscribe, () => shown);
}
