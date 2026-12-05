import { createContext, use } from "react";

import type { DrawerMotion } from "../drawer/useDrawerMotion";
import type { BottomNavMetrics } from "./bottomNavLayout";
import type { ChatParams, MatterShellParamList } from "./matterRoutes";

export type MatterSection = keyof MatterShellParamList;

export interface ShellChrome {
  readonly nav: BottomNavMetrics;
  /** The drawer under the page on a phone. At regular width it is the sidebar, always open. */
  readonly drawer: DrawerMotion | null;
  readonly sidebar: boolean;
  /** Dockside's nav floats over every scene, Home included (the phone's Tab Bar navigation). */
  readonly tabs: boolean;
  /** The sections the shell has now (Canvas only while Matter Design is on somewhere). */
  readonly sections: ReadonlyArray<MatterSection>;
  readonly section: MatterSection;
  /** Shows a section, closing the drawer over it. Choosing the shown one returns to its root. */
  readonly openSection: (section: MatterSection) => void;
  /** At regular width a chat opens beside the sidebar, in Home's place; on a phone it pushes. */
  readonly openChat: ((chat: ChatParams) => void) | null;
  /** The chat open beside the sidebar, if any. */
  readonly chat: ChatParams | null;
  /**
   * A section's first page reports while its search field holds the bar: the menu disc over the
   * bar steps aside, as the bar's own items do.
   */
  readonly setSearching: (searching: boolean) => void;
}

export const ShellChromeContext = createContext<ShellChrome | null>(null);

export function useShellChrome(): ShellChrome {
  const chrome = use(ShellChromeContext);
  if (!chrome) throw new Error("useShellChrome needs the Matter shell above it.");
  return chrome;
}
