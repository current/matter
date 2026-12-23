import { useSyncExternalStore } from "react";

let woken = false;
const listeners = new Set<() => void>();

/** Signals the lazy Island / global Voice Mode host to mount. */
export function wakeVoiceAssistantHost() {
  if (woken) return;
  woken = true;
  for (const listener of listeners) listener();
}

export function useVoiceAssistantHostWoken() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => woken,
    () => false,
  );
}
