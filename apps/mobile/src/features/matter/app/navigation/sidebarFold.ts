import { useSyncExternalStore } from "react";

/** Each posture remembers its own fold: upright starts shut, held as a book it starts pinned. */
export type SidebarFoldPosture = "upright" | "book";

export type SidebarFoldStart = "tap" | "gesture" | { readonly chat: string };

export interface SidebarFoldMeta {
  readonly start: SidebarFoldStart;
  /** Non-zero when a UI-thread tap or gesture initiated this fold; 0 when JS initiated it. */
  readonly uiToken: number;
  /** Monotonic version incremented on JS-initiated folds so the UI thread executes each once. */
  readonly jsVersion: number;
}

/**
 * Whether the pinned sidebar is folded, per posture, outside React state: the shell renders every
 * page again on each of its renders, so a fold re-renders only those that read it here.
 */
export function createSidebarFolds() {
  const folded: Record<SidebarFoldPosture, boolean> = { upright: true, book: false };
  const meta: Record<SidebarFoldPosture, SidebarFoldMeta> = {
    upright: { start: "tap", uiToken: 0, jsVersion: 0 },
    book: { start: "tap", uiToken: 0, jsVersion: 0 },
  };
  let jsVersion = 0;
  // RN can still send the original row a press when the sidebar pan ends. Each new
  // touch clears the flag, so the next tap is independent of how long the drag took.
  let dragged = false;
  const listeners = new Set<() => void>();
  return {
    get: (posture: SidebarFoldPosture) => folded[posture],
    noteDrag: (next: boolean) => {
      dragged = next;
    },
    takeDrag: () => {
      const wasDrag = dragged;
      dragged = false;
      return wasDrag;
    },
    start: (posture: SidebarFoldPosture) => meta[posture].start,
    meta: (posture: SidebarFoldPosture) => meta[posture],
    set: (
      posture: SidebarFoldPosture,
      next: boolean,
      start: SidebarFoldStart = "tap",
      uiToken = 0,
    ) => {
      if (folded[posture] === next) return;
      folded[posture] = next;
      if (uiToken === 0) jsVersion += 1;
      meta[posture] = { start, uiToken, jsVersion };
      for (const listener of listeners) listener();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

export type SidebarFolds = ReturnType<typeof createSidebarFolds>;

/** The fold the posture showing reads. */
export interface SidebarFoldSource {
  readonly folds: SidebarFolds;
  readonly posture: SidebarFoldPosture;
}

const noSubscribe = () => () => undefined;
const DEFAULT_META: SidebarFoldMeta = { start: "tap", uiToken: 0, jsVersion: 0 };

/**
 * Whether the pinned sidebar is folded, or what a reader makes of it (`pick` returns a primitive):
 * a reader re-renders only when its pick changes.
 */
export function useSidebarFolded<T extends string | number | boolean = boolean>(
  source: SidebarFoldSource | null,
  pick?: (folded: boolean) => T,
): T {
  const read = () => {
    const folded = source === null ? false : source.folds.get(source.posture);
    return (pick ? pick(folded) : folded) as T;
  };
  return useSyncExternalStore(source?.folds.subscribe ?? noSubscribe, read);
}

/** A gesture already drives the edge. A chat pick waits for its rows before moving it. */
export function useSidebarFoldStart(source: SidebarFoldSource | null): SidebarFoldStart {
  return useSyncExternalStore(source?.folds.subscribe ?? noSubscribe, () =>
    source === null ? "tap" : source.folds.start(source.posture),
  );
}

/** Metadata for the active fold, including its UI-thread token or JS version. */
export function useSidebarFoldMeta(source: SidebarFoldSource | null): SidebarFoldMeta {
  return useSyncExternalStore(source?.folds.subscribe ?? noSubscribe, () =>
    source === null ? DEFAULT_META : source.folds.meta(source.posture),
  );
}
