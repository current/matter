import { asideSessionIdOfThread } from "@t3tools/client-runtime/matter/aside";
import { useSyncExternalStore } from "react";

import { writeFileAtomically } from "../../../../lib/atomic-file";
import type { ChatParams } from "./matterRoutes";

export const MATTER_LAST_CHAT_STORAGE_KEY = "mattr:mobile-last-chat:v1";
// Its own file, like the other per-device Matter choices.
const FILE_NAME = "matter-last-chat.json";

export function parseStoredLastChat(raw: string | null): ChatParams | null {
  if (raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== "object") return null;
    const chat = (parsed as Record<string, unknown>)[MATTER_LAST_CHAT_STORAGE_KEY];
    if (chat === null || typeof chat !== "object") return null;
    const { environmentId, threadId } = chat as Record<string, unknown>;
    return typeof environmentId === "string" &&
      environmentId !== "" &&
      typeof threadId === "string" &&
      threadId !== ""
      ? { environmentId, threadId }
      : null;
  } catch {
    return null;
  }
}

export type LastChatRestoreStep = "wait" | "restore" | "give-up";

/**
 * What relaunch does with the chat stored as last showing in Home's place. It reopens only while
 * nothing else has been opened (a link, a tap, another section) and the shell knows the thread;
 * it gives up once the thread's machine is live without it, or the launch window has passed, so a
 * slow machine never swaps the page under someone already typing on Home.
 */
export function lastChatRestoreStep(input: {
  /** A chat opens in Home's place here (not under the phone's Tab Bar). */
  readonly inPage: boolean;
  readonly onHome: boolean;
  readonly open: ChatParams | null;
  readonly loaded: boolean;
  readonly stored: ChatParams | null;
  readonly threadKnown: boolean;
  readonly machineLive: boolean;
  readonly expired: boolean;
}): LastChatRestoreStep {
  if (!input.inPage || !input.onHome || input.open !== null) return "give-up";
  if (!input.loaded) return input.expired ? "give-up" : "wait";
  if (input.stored === null) return "give-up";
  // Aside has its own HTTP transcript. Its id will never appear in the machine's thread shell.
  if (asideSessionIdOfThread(input.stored.threadId) !== null) return "restore";
  if (input.threadKnown) return "restore";
  if (input.machineLive || input.expired) return "give-up";
  return "wait";
}

type Snapshot = {
  readonly loaded: boolean;
  readonly value: ChatParams | null;
  /** This launch's restore has run (or given up); the shell remounting must not run it again. */
  readonly settled: boolean;
  /** The chat this launch reopens, until it shows. */
  readonly reopening: ChatParams | null;
};

let snapshot: Snapshot = { loaded: false, value: null, settled: false, reopening: null };
let loading: Promise<void> | null = null;
let writing: Promise<void> = Promise.resolve();
const listeners = new Set<() => void>();

function emit(next: Snapshot) {
  snapshot = next;
  for (const listener of listeners) listener();
}

async function storeFile() {
  const { File, Paths } = await import("expo-file-system");
  return new File(Paths.document, FILE_NAME);
}

export function loadLastChat() {
  loading ??= storeFile()
    .then(async (file) => (file.exists ? parseStoredLastChat(await file.text()) : null))
    .catch(() => null)
    .then((value) => {
      // A chat recorded before the file was read wins over the file.
      if (!snapshot.loaded) emit({ ...snapshot, loaded: true, value });
    });
  return loading;
}

export function pendingLastChat(): ChatParams | null {
  return snapshot.settled ? null : snapshot.value;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  void loadLastChat();
  return () => listeners.delete(listener);
}

const getSnapshot = () => snapshot;

const sameChat = (a: ChatParams | null, b: ChatParams | null) =>
  a === b || (a?.environmentId === b?.environmentId && a?.threadId === b?.threadId);

/** Records the chat showing in Home's place on this device; null when Home shows none. */
export function setLastChat(value: ChatParams | null) {
  if (snapshot.loaded && sameChat(snapshot.value, value)) return;
  const stored =
    value === null ? null : { environmentId: value.environmentId, threadId: value.threadId };
  emit({ ...snapshot, loaded: true, value: stored });
  const text = JSON.stringify({ [MATTER_LAST_CHAT_STORAGE_KEY]: stored });
  // One write at a time, so quick switches land in order.
  writing = writing
    .then(() => storeFile())
    .then((file) => writeFileAtomically(file, text))
    .catch(() => undefined);
}

export function settleLastChatRestore(reopening: ChatParams | null = null) {
  if (!snapshot.settled) emit({ ...snapshot, settled: true, reopening });
}

/** The reopened chat is on screen: Home is Home again from here. */
export function endLastChatReopening() {
  if (snapshot.reopening !== null) emit({ ...snapshot, reopening: null });
}

/** The chat last showing in Home's place; `loaded` is false until the file has been read. */
export function useLastChat(): Snapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
