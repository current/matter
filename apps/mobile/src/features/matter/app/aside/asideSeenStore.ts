import {
  ASIDE_SEEN_STORAGE_KEY,
  parseAsideSeen,
  withAsideSeen,
  type AsideSeen,
} from "@t3tools/client-runtime/matter/aside";
import type { AsideSession } from "@t3tools/contracts/matterAside";
import { useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";

import { writeFileAtomically } from "../../../../lib/atomic-file";

/**
 * Aside chats this device showed, with the newest update it showed: Matter can't mark a chat read
 * in Aside, so the list reads this beside Aside's `readAt` (`isAsideUnread`), as the web does.
 */

const FILE_NAME = "matter-aside-seen.json";

let snapshot: AsideSeen = {};
let loaded = false;
let loading: Promise<void> | null = null;
let writing: Promise<void> = Promise.resolve();
const listeners = new Set<() => void>();

function emit(next: AsideSeen) {
  snapshot = next;
  for (const listener of listeners) listener();
}

async function storeFile() {
  const { File, Paths } = await import("expo-file-system");
  return new File(Paths.document, FILE_NAME);
}

function load() {
  loading ??= storeFile()
    .then(async (file) => {
      if (!file.exists) return {};
      const parsed: unknown = JSON.parse(await file.text());
      return parseAsideSeen(
        typeof parsed === "object" && parsed !== null
          ? (parsed as Record<string, unknown>)[ASIDE_SEEN_STORAGE_KEY]
          : null,
      );
    })
    .catch((): AsideSeen => ({}))
    .then((stored) => {
      // Showings marked before the file was read stay on top of it.
      if (!loaded) {
        emit(
          Object.entries(snapshot).reduce(
            (seen, [id, updatedAt]) => withAsideSeen(seen, id, updatedAt),
            stored,
          ),
        );
      }
      loaded = true;
    });
}

function markAsideSeen(sessionId: string, updatedAt: string) {
  const next = withAsideSeen(snapshot, sessionId, updatedAt);
  if (next === snapshot) return;
  emit(next);
  writing = Promise.all([writing, loading])
    .then(() => storeFile())
    .then((file) =>
      writeFileAtomically(file, JSON.stringify({ [ASIDE_SEEN_STORAGE_KEY]: snapshot })),
    )
    .catch(() => undefined);
}

function subscribe(listener: () => void) {
  load();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const getSnapshot = () => snapshot;

export function useAsideSeen(): AsideSeen {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** Marks the chat seen at each update it shows while the app is in front. */
export function useMarkAsideSeen(session: AsideSession | null): void {
  const sessionId = session?.id ?? null;
  const updatedAt = session?.updatedAt ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- records on disk that this device showed the chat, and catches up when the app comes back to the front
  useEffect(() => {
    if (sessionId === null || updatedAt === null) return;
    load();
    const mark = () => {
      if (AppState.currentState === "active") markAsideSeen(sessionId, updatedAt);
    };
    mark();
    const subscription = AppState.addEventListener("change", mark);
    return () => subscription.remove();
  }, [sessionId, updatedAt]);
}
