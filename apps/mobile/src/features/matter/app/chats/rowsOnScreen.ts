import { createContext, use, useState, useSyncExternalStore } from "react";

interface Viewable<Entry> {
  readonly viewableItems: ReadonlyArray<{ readonly key: string; readonly item: Entry }>;
}

/** Which chats of a list are on screen, so a row asks for itself without its list drawing again. */
export function createRowsOnScreen<Entry>(chatKey?: (entry: Entry) => string) {
  let keys: ReadonlySet<string> = new Set();
  const listeners = new Set<() => void>();
  return {
    has: (key: string) => keys.has(key),
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** The list's `onViewableItemsChanged`. */
    update: ({ viewableItems }: Viewable<Entry>) => {
      keys = new Set(viewableItems.map(({ key, item }) => (chatKey ? chatKey(item) : key)));
      for (const listener of listeners) listener();
    },
  };
}

export type RowsOnScreen = Pick<ReturnType<typeof createRowsOnScreen>, "has" | "subscribe">;

/** Null where a list doesn't say, or for rows outside its data, such as a header's: those count. */
export const RowsOnScreenContext = createContext<RowsOnScreen | null>(null);

export function useRowsOnScreen<Entry>(chatKey?: (entry: Entry) => string) {
  return useState(() => createRowsOnScreen(chatKey))[0];
}

const never = () => () => {};

export function useRowOnScreen(key: string): boolean {
  const rows = use(RowsOnScreenContext);
  return useSyncExternalStore(rows?.subscribe ?? never, () => rows?.has(key) ?? true);
}
