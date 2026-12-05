import { useEffect, useSyncExternalStore } from "react";

import type { DrawerChatsEntry } from "../drawer/drawerChats";
import { chatKey } from "../navigation/chatPlacement";
import type { ChatParams } from "../navigation/matterRoutes";

const NONE: ReadonlyArray<ChatParams> = [];
let order = NONE;
const listeners = new Set<() => void>();

function set(next: ReadonlyArray<ChatParams>) {
  if (next === order) return;
  order = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const hasChats = () => order.length > 0;

function drawerChatOrder(entries: ReadonlyArray<DrawerChatsEntry>): ReadonlyArray<ChatParams> {
  return entries.flatMap((entry) =>
    entry.type === "chat"
      ? [{ environmentId: entry.item.ref.environmentId, threadId: entry.item.ref.threadId }]
      : [],
  );
}

/**
 * The drawer hands its rows here, so ↑ and ↓ walk the list it draws (its filter, its folded
 * Pinned) without building the Timeline a second time. No drawer (the Tab Bar) lists nothing.
 * Null leaves the order to another sidebar (the full one over the Duo's rail).
 */
export function usePublishChatOrder(entries: ReadonlyArray<DrawerChatsEntry> | null) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the drawer's rows to the keyboard commands' module store, read when a key is pressed
  useEffect(() => {
    if (entries === null) return;
    set(drawerChatOrder(entries));
    return () => set(NONE);
  }, [entries]);
}

/** Whether the sidebar lists any chat; read in render to register ↑ and ↓. */
export function useHasChatOrder(): boolean {
  return useSyncExternalStore(subscribe, hasChats, hasChats);
}

/** The listed chats at the moment a key is pressed. */
export function readChatOrder(): {
  readonly keys: ReadonlyArray<string>;
  readonly byKey: ReadonlyMap<string, ChatParams>;
} {
  const byKey = new Map(order.map((chat) => [chatKey(chat)!, chat]));
  return { keys: [...byKey.keys()], byKey };
}
