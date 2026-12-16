import {
  EMPTY_MATTER_CLOUD_CHAT_MARKS,
  MATTER_CLOUD_CHAT_MARKS_STORAGE_KEY,
  parseMatterCloudChatMarks,
  withCloudChatPinned,
  withCloudChatSeen,
  withCloudChatUnread,
  type MatterCloudChatMarks,
} from "@t3tools/client-runtime/matter/cloud-chats";
import { useEffect, useSyncExternalStore } from "react";

/**
 * This device's pins and read marks for cloud chats. Claude's sessions API has neither, so they
 * live in `localStorage` beside claude.ai's own unread flag.
 */

let marks: MatterCloudChatMarks | null = null;
const listeners = new Set<() => void>();

function read(): MatterCloudChatMarks {
  try {
    return parseMatterCloudChatMarks(
      JSON.parse(localStorage.getItem(MATTER_CLOUD_CHAT_MARKS_STORAGE_KEY) ?? "{}"),
    );
  } catch {
    return EMPTY_MATTER_CLOUD_CHAT_MARKS;
  }
}

const getMarks = (): MatterCloudChatMarks => (marks ??= read());

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function write(next: MatterCloudChatMarks) {
  if (next === getMarks()) return;
  marks = next;
  try {
    localStorage.setItem(MATTER_CLOUD_CHAT_MARKS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Storage full or off: the mark lasts for this page.
  }
  for (const listener of listeners) listener();
}

export function useCloudChatMarks(): MatterCloudChatMarks {
  return useSyncExternalStore(subscribe, getMarks, getMarks);
}

export function setCloudChatPinned(sessionId: string, pinned: boolean): void {
  write(withCloudChatPinned(getMarks(), sessionId, pinned ? new Date().toISOString() : null));
}

export function markCloudChatRead(sessionId: string, updatedAt: string): void {
  write(withCloudChatSeen(getMarks(), sessionId, updatedAt));
}

export function markCloudChatUnread(sessionId: string): void {
  write(withCloudChatUnread(getMarks(), sessionId, new Date().toISOString()));
}

/** Marks the chat seen at each update it shows while the page is in front. */
export function useMarkCloudChatSeen(sessionId: string, updatedAt: string | null): void {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- records in localStorage that this device showed the chat, and catches up when the page comes back to the front
  useEffect(() => {
    if (updatedAt === null) return;
    const mark = () => {
      if (document.visibilityState === "visible") markCloudChatRead(sessionId, updatedAt);
    };
    mark();
    document.addEventListener("visibilitychange", mark);
    return () => document.removeEventListener("visibilitychange", mark);
  }, [sessionId, updatedAt]);
}

/** Tests only. */
export function resetCloudChatMarksForTests(): void {
  marks = EMPTY_MATTER_CLOUD_CHAT_MARKS;
  for (const listener of listeners) listener();
}
