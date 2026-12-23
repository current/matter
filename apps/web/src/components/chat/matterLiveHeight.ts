import { useLayoutEffect, useState } from "react";

/**
 * A height that changes on every frame of a glide. Only what draws it subscribes, so the chat
 * around it, thousands of rows included, doesn't render again for each pixel.
 */
export interface MatterLiveHeight {
  readonly read: () => number;
  readonly write: (height: number) => void;
  readonly subscribe: (listener: () => void) => () => void;
}

export function createMatterLiveHeight(): MatterLiveHeight {
  let current = 0;
  const listeners = new Set<() => void>();
  return {
    read: () => current,
    write: (height) => {
      if (height === current) return;
      current = height;
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export type MatterHeightSource = number | MatterLiveHeight;

export const readMatterHeight = (source: MatterHeightSource) =>
  typeof source === "number" ? source : source.read();

export function useMatterHeight(source: MatterHeightSource): number {
  const [height, setHeight] = useState(() => readMatterHeight(source));
  // A layout effect, not useSyncExternalStore: that subscribes after paint, and would miss the
  // height the chat measures as it mounts, showing one frame without it.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows a height measured from the DOM, before the frame it belongs to paints
  useLayoutEffect(() => {
    if (typeof source === "number") return;
    const follow = () => setHeight(source.read());
    follow();
    return source.subscribe(follow);
  }, [source]);
  return typeof source === "number" ? source : height;
}
