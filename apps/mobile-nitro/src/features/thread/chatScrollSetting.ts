import { DEFAULT_SEND_TO_TOP } from "@t3tools/client-runtime/matter/chat-scroll";
import { useSyncExternalStore } from "react";

import { t3Platform } from "../../platform/native.ts";
import { decodeScrollToNewMessages, encodeScrollToNewMessages } from "./chatScrollAdapter.logic.ts";

let loaded = false;
let currentValue = DEFAULT_SEND_TO_TOP;
let writes: Promise<void> = Promise.resolve();
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function ensureLoaded(): void {
  if (loaded) return;
  loaded = true;
  let raw: string | undefined;
  try {
    raw = t3Platform().readChatScrollSetting();
  } catch {
    raw = undefined;
  }
  currentValue = decodeScrollToNewMessages(raw);
}

export function readScrollToNewMessages(): boolean {
  ensureLoaded();
  return currentValue;
}

export function setScrollToNewMessages(value: boolean): Promise<void> {
  ensureLoaded();
  if (currentValue !== value) {
    currentValue = value;
    emit();
  }
  const encoded = encodeScrollToNewMessages(value);
  writes = writes
    .catch(() => undefined)
    .then(() => t3Platform().writeChatScrollSetting(encoded))
    .catch(() => undefined);
  return writes;
}

function subscribe(listener: () => void): () => void {
  ensureLoaded();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Per-device "Scroll to new messages" preference (default true, preserves mattr:chat-send-to-top:v1). */
export function useScrollToNewMessages(): boolean {
  return useSyncExternalStore(subscribe, readScrollToNewMessages, readScrollToNewMessages);
}
