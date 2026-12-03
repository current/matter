import { createContext, use } from "react";
import type { SharedValue } from "react-native-reanimated";

import type { BottomNavMetrics } from "./bottomNavLayout";

export interface ShellChrome {
  /** How far Home's page has slid aside to show the drawer. The nav rides along with it. */
  readonly homeOffset: SharedValue<number>;
  readonly nav: BottomNavMetrics;
  /** Regular width: the drawer stays open as a sidebar and Home has no menu button. */
  readonly sidebar: boolean;
}

export const ShellChromeContext = createContext<ShellChrome | null>(null);

export function useShellChrome(): ShellChrome {
  const chrome = use(ShellChromeContext);
  if (!chrome) throw new Error("useShellChrome needs the Matter shell above it.");
  return chrome;
}
