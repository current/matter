import type { ScopedThreadRef } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";

let openRef: ScopedThreadRef | null = null;
// Chats the shell doesn't hold (cloud chats) pass their title in.
let openTitle: string | null = null;
const listeners = new Set<() => void>();
const emit = () => {
  for (const listener of listeners) listener();
};

/** Opens the recap dialog for a thread; opening it is the request that makes a recap. */
export function openMatterThreadRecap(ref: ScopedThreadRef, title: string | null = null): void {
  openRef = ref;
  openTitle = title;
  emit();
}

export function closeMatterThreadRecap(): void {
  openRef = null;
  emit();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function useMatterThreadRecapOpen(): {
  readonly ref: ScopedThreadRef | null;
  readonly title: string | null;
} {
  const ref = useSyncExternalStore(
    subscribe,
    () => openRef,
    () => null,
  );
  return { ref, title: openTitle };
}
