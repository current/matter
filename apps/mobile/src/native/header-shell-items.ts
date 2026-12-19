import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import { createContext } from "react";

export type KeyboardRailItem = Extract<NativeStackHeaderItem, { type: "button" | "menu" }>;

/**
 * A shell's own actions, added to the bar of each page under it (sheets and modals keep their
 * own): Matter's sidebar toggle on a stack's first page, and Search and New chat in the toolbar,
 * while its pages' bars sit in the iPhone Duo's vertical bar.
 */
export interface ShellBarItems {
  readonly leading: ReadonlyArray<NativeStackHeaderItem>;
  readonly toolbar: ReadonlyArray<NativeStackHeaderItem>;
  /** A pushed page's Back sits on the Duo's tabletop deck, so its bar draws none. */
  readonly backOnDeck: boolean;
  /** Leading padding reserved before an inline root title for the fixed Duo sidebar toggle. */
  readonly titleLeadingReserve?: number;
  /**
   * While the keyboard is up on the Duo's vertical bar, the focused screen hands its trailing
   * controls to the shell's composer-glass rail pill so they sit level with the composer.
   */
  readonly setKeyboardRail?: (
    ownerId: string,
    items: ReadonlyArray<KeyboardRailItem> | null,
  ) => void;
}

export const ShellBarItemsContext = createContext<ShellBarItems | null>(null);

/**
 * Room a page's bar keeps empty at its trailing end, so it lays out for the narrower page while
 * the sidebar's width slides: the page then spans the wider width, and a title laid out across it
 * would ride under the Duo's status block, which shares the bar's row upright.
 */
export const BarTrailingReserveContext = createContext(0);

/**
 * Leading width covered by an anchored sidebar (Duo landscape) while the stack's native bar stays
 * pinned at the window's leading edge, so inline titles keep clear of the open sidebar.
 */
export const BarAnchoredLeadingContext = createContext(0);

/**
 * Visible horizontal width available to the navigation bar (excluding any sliding trailing reserve
 * and vertical rail), so custom inline `titleItem` views ellipsize before trailing actions and the
 * Duo's shared status band.
 */
export const BarAvailableWidthContext = createContext<number | null>(null);
