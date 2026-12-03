import { createContext, use } from "react";
import type { SharedValue } from "react-native-reanimated";

import type { DrawerMotion } from "../drawer/useDrawerMotion";
import type { BottomNavMetrics } from "./bottomNavLayout";
import type { MatterShellParamList } from "./matterRoutes";

export type MatterSection = keyof MatterShellParamList;

export interface ShellChrome {
  readonly nav: BottomNavMetrics;
  /** The drawer under the page on a phone. At regular width it is the sidebar, always open. */
  readonly drawer: DrawerMotion | null;
  readonly sidebar: boolean;
  /** The sections the shell has now (Canvas only while Matter Design is on somewhere). */
  readonly sections: ReadonlyArray<MatterSection>;
  readonly section: MatterSection;
  /** Shows a section, closing the drawer over it. Choosing the shown one returns to its root. */
  readonly openSection: (section: MatterSection) => void;
  /** Runs 0 → 1 as a phone returns to Home from a section, so Home's composer rises as the nav sinks. */
  readonly homeEnter: SharedValue<number>;
}

export const ShellChromeContext = createContext<ShellChrome | null>(null);

export function useShellChrome(): ShellChrome {
  const chrome = use(ShellChromeContext);
  if (!chrome) throw new Error("useShellChrome needs the Matter shell above it.");
  return chrome;
}
