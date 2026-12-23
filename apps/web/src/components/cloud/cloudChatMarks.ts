import {
  EMPTY_MATTER_CLOUD_CHAT_MARKS,
  MATTER_CLOUD_CHAT_MARKS_STORAGE_KEY,
  markedCloudChats,
  parseMatterCloudChatMarks,
  type MatterCloudChatMarks,
} from "@t3tools/client-runtime/matter/cloud-chats";
import type { ClaudeCloudRemoteSession } from "@t3tools/contracts";

import { openClaudeCloudSession, settle } from "../../addons/claudeCloudApi";
import type { MatterApiConfig } from "../../addons/matterApi";
import { refreshClaudeCloudSessions } from "./claudeCloudStore";

/**
 * The pins and read marks an older Matter kept for cloud chats on this device. A thread holds both
 * now, so each marked session is opened as a thread once, carrying its marks. The old record stays
 * where it was.
 */

const CARRIED_STORAGE_KEY = "mattr:cloud-chats:carried:v1";

function read(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}

let marks: MatterCloudChatMarks | null = null;

/** Nothing writes these any more, so they are read once per page. */
export const getCloudChatMarks = (): MatterCloudChatMarks =>
  (marks ??=
    typeof localStorage === "undefined"
      ? EMPTY_MATTER_CLOUD_CHAT_MARKS
      : parseMatterCloudChatMarks(read(MATTER_CLOUD_CHAT_MARKS_STORAGE_KEY)));

function carriedIds(): ReadonlyArray<string> {
  const value = read(CARRIED_STORAGE_KEY);
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [];
}

/** One try per page: a session that couldn't be opened keeps its marks for the next one. */
const tried = new Set<string>();

export async function carryCloudChatMarks(
  config: MatterApiConfig,
  sessions: ReadonlyArray<ClaudeCloudRemoteSession>,
  threadSessionIds: ReadonlyArray<string>,
): Promise<void> {
  const marks = getCloudChatMarks();
  const carried = new Set(carriedIds());
  // Another device may have made the thread already, without knowing of this one's pin.
  const pinnedThreads = threadSessionIds.filter((id) => id in marks.pinned);
  const marked = [
    ...markedCloudChats(sessions, marks),
    ...pinnedThreads.map((id) => ({ id, instanceId: undefined })),
  ].filter(({ id }) => !carried.has(id) && !tried.has(id));
  if (marked.length === 0) return;
  for (const { id } of marked) tried.add(id);
  for (const { id, instanceId } of marked) {
    const opened = await settle(
      openClaudeCloudSession(config, id, {
        ...(instanceId === undefined ? {} : { instanceId }),
        ...(id in marks.pinned ? { pinned: true } : {}),
        ...(id in marks.unread ? { unread: true } : {}),
      }),
    );
    if (!opened.ok) continue;
    try {
      localStorage.setItem(CARRIED_STORAGE_KEY, JSON.stringify([...carriedIds(), id]));
    } catch {
      // Storage off: opening it again finds the same thread.
    }
  }
  refreshClaudeCloudSessions();
}

/** Tests only: reads the marks and tries every session again. */
export function resetCloudChatMarksForTests(): void {
  marks = null;
  tried.clear();
}
