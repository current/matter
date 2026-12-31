import {
  ASIDE_SEEN_STORAGE_KEY,
  parseAsideSeen,
  withAsideSeen,
  type AsideSeen,
} from "@t3tools/client-runtime/matter/aside";
import type { AsideSession } from "@t3tools/contracts/matterAside";
import { useEffect, useSyncExternalStore } from "react";

/**
 * Aside chats this device showed, by id, with the newest update it showed. Matter can't mark a
 * chat read in Aside, so its own sidebar reads this beside Aside's `readAt`.
 */

let seen: AsideSeen | null = null;
const listeners = new Set<() => void>();

function read(): AsideSeen {
  try {
    return parseAsideSeen(JSON.parse(localStorage.getItem(ASIDE_SEEN_STORAGE_KEY) ?? "{}"));
  } catch {
    return {};
  }
}

const getSeen = (): AsideSeen => (seen ??= read());

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function markAsideSeen(sessionId: string, updatedAt: string): void {
  const current = getSeen();
  const next = withAsideSeen(current, sessionId, updatedAt);
  if (next === current) return;
  seen = next;
  try {
    localStorage.setItem(ASIDE_SEEN_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Storage full or off: the mark lasts for this page.
  }
  for (const listener of listeners) listener();
}

export function useAsideSeen(): AsideSeen {
  return useSyncExternalStore(subscribe, getSeen, getSeen);
}

/** Marks the chat seen at each update it shows while the page is in front. */
export function useMarkAsideSeen(session: AsideSession | null): void {
  const sessionId = session?.id ?? null;
  const updatedAt = session?.updatedAt ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- records in localStorage that this device showed the chat, and catches up when the page comes back to the front
  useEffect(() => {
    if (sessionId === null || updatedAt === null) return;
    const mark = () => {
      if (document.visibilityState === "visible") markAsideSeen(sessionId, updatedAt);
    };
    mark();
    document.addEventListener("visibilitychange", mark);
    return () => document.removeEventListener("visibilitychange", mark);
  }, [sessionId, updatedAt]);
}
