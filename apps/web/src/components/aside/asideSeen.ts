import type { AsideSession } from "@t3tools/contracts";
import { useEffect, useSyncExternalStore } from "react";

/**
 * Aside chats this device showed, by id, with the newest update it showed. Matter can't mark a
 * chat read in Aside, so its own sidebar reads this beside Aside's `readAt`.
 */

const STORAGE_KEY = "mattr:aside:seen:v1";
const LIMIT = 300;

type Seen = Readonly<Record<string, string>>;

function read(): Seen {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    if (typeof parsed !== "object" || parsed === null) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter((entry): entry is [string, string] => {
        return typeof entry[1] === "string";
      }),
    );
  } catch {
    return {};
  }
}

let seen: Seen | null = null;
const listeners = new Set<() => void>();

const getSeen = (): Seen => (seen ??= read());

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function markAsideSeen(sessionId: string, updatedAt: string): void {
  const current = getSeen();
  const known = current[sessionId];
  if (known !== undefined && known >= updatedAt) return;
  // Newest first, so the oldest fall off past the limit.
  const entries = Object.entries({ ...current, [sessionId]: updatedAt })
    .sort((left, right) => right[1].localeCompare(left[1]))
    .slice(0, LIMIT);
  seen = Object.fromEntries(entries);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(seen));
  } catch {
    // Storage full or off: the mark lasts for this page.
  }
  for (const listener of listeners) listener();
}

export function useAsideSeen(): Seen {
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
