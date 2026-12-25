import { useFocusEffect } from "@react-navigation/native";
import { useCallback, useState, useSyncExternalStore } from "react";

/** Grows each time the bar's menus are known to be shut after one was held open. */
let shuts = 0;
let held = false;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** No bar menu is open: a touch reached the page under it, or a pick shut it. */
export function noteMenusShut() {
  if (!held) return;
  held = false;
  shuts += 1;
  for (const listener of listeners) listener();
}

/**
 * A bar filter's glyph, filled while it filters. UIKit shuts an open menu when its button changes,
 * and never tells the app that one was shut. So a pick that leaves the menu open calls `hold` with
 * its change, and the glyph follows once the menu is known to be gone: at the next touch on the
 * page, as the page leaves, or with a pick that shuts the menu, which calls `noteMenusShut`.
 */
export function useFilterGlyph(filtered: boolean) {
  const now = useSyncExternalStore(subscribe, () => shuts);
  const [kept, setKept] = useState<{ readonly filtered: boolean; readonly shuts: number } | null>(
    null,
  );
  const hold = useCallback(() => {
    held = true;
    setKept((current) => (current?.shuts === shuts ? current : { filtered, shuts }));
  }, [filtered]);
  useFocusEffect(useCallback(() => noteMenusShut, []));
  const shown = kept?.shuts === now ? kept.filtered : filtered;
  const glyph = shown
    ? ("line.3.horizontal.decrease.circle.fill" as const)
    : ("line.3.horizontal.decrease" as const);
  return { glyph, hold };
}
