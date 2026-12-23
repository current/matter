import { useSyncExternalStore } from "react";
import { Dimensions } from "react-native";

import { MATTER_ACCESSIBILITY_FONT_SCALE } from "./tokens";

const listeners = new Set<() => void>();
const read = () => Dimensions.get("window").fontScale >= MATTER_ACCESSIBILITY_FONT_SCALE;
let large = read();
Dimensions.addEventListener("change", () => {
  if (large === (large = read())) return;
  for (const listener of listeners) listener();
});
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/**
 * `useAccessibilityTextSize` for a view drawn by the hundred: it renders again only as the text
 * crosses into the accessibility sizes, never for a new window size (a fold, a turn).
 */
export function useLargeText(): boolean {
  return useSyncExternalStore(subscribe, () => large);
}
