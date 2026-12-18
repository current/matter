import { createContext, use } from "react";
import type { SharedValue } from "react-native-reanimated";

import type { DrawerMotion } from "../drawer/useDrawerMotion";
import type { BottomNavMetrics } from "./bottomNavLayout";
import type { ChatParams, MatterShellParamList } from "./matterRoutes";
import { useSidebarFolded, type SidebarFoldSource } from "./sidebarFold";

export type MatterSection = keyof MatterShellParamList;

export interface ShellChrome {
  readonly nav: BottomNavMetrics;
  readonly zen: boolean;
  /** Bot Mode: its bar floats over every section, Home shows the crew, and chats push. */
  readonly botMode: boolean;
  /** The drawer under the page on a phone. At regular width it is the sidebar, always open. */
  readonly drawer: DrawerMotion | null;
  readonly sidebar: boolean;
  /**
   * What the page's menu disc drives: the drawer, or the pinned sidebar's fold to its icon rail.
   * Pages keep room for the disc while it is set.
   */
  readonly menu: DrawerMotion | null;
  /**
   * The drawer the page's own menu disc opens: a phone's, without the Duo's vertical bar (which
   * carries the toggle as a bar item). A pinned sidebar or rail carries its toggle itself.
   */
  readonly menuDisc: DrawerMotion | null;
  /** Whether the sidebar lies under the page (`drawer`) or is pinned beside it (`column`). */
  readonly sidebarMode: "drawer" | "column";
  /**
   * The pinned sidebar's fold, where it folds (the Duo): read through `useSidebarMode`, so a fold
   * re-renders only its readers, never the shell or its pages.
   */
  readonly sidebarFold: SidebarFoldSource | null;
  /** Whether the pinned sidebar folds to its icon rail; otherwise it folds away (`shut`). */
  readonly sidebarRail: boolean;
  /** The sidebar's full width as a column, or the drawer's. */
  readonly sidebarWidth: number;
  /** Opens or closes the drawer, or folds the pinned sidebar to its rail and back. */
  readonly toggleSidebar: () => void;
  /**
   * The page's bar items sit in the system's vertical bar beside it (the iPhone Duo), with the
   * sidebar toggle in place of the menu disc and the shell's Search and New chat low, in thumb
   * reach. The drawer slides over the page, which stays put, so the bar keeps them while it shows.
   */
  readonly verticalBar: boolean;
  /**
   * The vertical bar holds Home, Tasks, Pull Requests and Settings as its tab bar with New chat
   * apart, and the sidebar lists the rest as rows under its Search. Closed and held sideways the
   * bar is too short for them, so there the drawer keeps every destination.
   */
  readonly barTabs: boolean;
  /**
   * Where the navigation bar's row starts: under the status bar, or 24pt down on the iPhone Duo
   * whatever its top inset. Views drawn over the bar (the menu disc, the drawer's header) start
   * here.
   */
  readonly barTop: number;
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
  /**
   * The Home navigation's way back: shows the home page (its chats and bots) from any other
   * section. Null under every other navigation.
   */
  readonly showHomePage: (() => void) | null;
}

export const ShellChromeContext = createContext<ShellChrome | null>(null);

/**
 * False while a section shown under the open drawer waits for the page to rest in place, when it
 * mounts again: what it starts on mount (a focused field) waits for this.
 */
export const PageHomeContext = createContext(true);

/**
 * The width the pinned sidebar leaves the page's content (less the crease and the bar beside it),
 * in the render that folds or unfolds it: a page that sizes rows from its own layout hears of a
 * fold a frame late. Null without a pinned sidebar, and after a turn or a fold of the device until
 * the sidebar next folds in place: the page then goes by its own layout.
 */
export interface PageContentWidth {
  /** The width the page has once its edge settles, from the render that starts the slide. */
  readonly width: number;
  readonly sliding: boolean;
  /** The page pushes off the window, with no vertical bar to clip against. */
  readonly push: boolean;
  /** A chat mounting under Home at the width it will have when the sidebar shuts. */
  readonly pickEdge: SharedValue<number> | null;
  /** The upright sidebar beside a page already on screen, including the start of a drag. */
  readonly reflow: {
    readonly edge: SharedValue<number>;
    readonly width: number;
    readonly open: boolean;
  } | null;
  /** The narrower of its widths before and after the slide, which its bar lays out for meanwhile. */
  readonly narrowest: number;
  /** The width left of the bar, frame by frame, which centred content stays centred in. */
  readonly visible: SharedValue<number>;
}

export const PageContentWidthContext = createContext<PageContentWidth | null>(null);

/**
 * What the shell keeps clear on each side: the Duo's vertical bar, a landscape notch. The shell
 * keeps them itself rather than through its screen's native inset (see `ShellSafeArea`).
 */
export const ShellSideInsetsContext = createContext({ left: 0, right: 0 });

/**
 * The full sidebar sliding over the page instead of the page sliding off it: on the Duo's inner
 * display upright, over its icon rail, and folded beside the vertical bar, which keeps the page's
 * bar items only while the page stays put.
 */
export const SidebarOverlayContext = createContext(false);

export function useShellChrome(): ShellChrome {
  const chrome = use(ShellChromeContext);
  if (!chrome) throw new Error("useShellChrome needs the Matter shell above it.");
  return chrome;
}

export type SidebarMode = "drawer" | "column" | "rail" | "shut";

/**
 * How the sidebar shows: under the page, pinned beside it, folded to its icon rail, or folded away
 * entirely (`shut`, upright on the Duo, where it pushes the page aside as it opens).
 */
export function sidebarModeOf(chrome: ShellChrome | null, folded: boolean): SidebarMode {
  if (!chrome || chrome.sidebarMode === "drawer") return "drawer";
  if (!folded || chrome.sidebarFold === null) return "column";
  return chrome.sidebarRail ? "rail" : "shut";
}

/**
 * The sidebar's mode, or what a reader makes of it (`pick` returns a primitive): a reader
 * re-renders on a fold only when its pick changes.
 */
export function useSidebarMode<T extends string | number | boolean = SidebarMode>(
  chrome: ShellChrome | null,
  pick?: (mode: SidebarMode) => T,
): T {
  return useSidebarFolded(chrome?.sidebarFold ?? null, (folded) => {
    const mode = sidebarModeOf(chrome, folded);
    return (pick ? pick(mode) : mode) as T;
  });
}
