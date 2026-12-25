import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import { createContext } from "react";
import type { SharedValue } from "react-native-reanimated";

export type KeyboardRailItem = Extract<NativeStackHeaderItem, { type: "button" | "menu" }>;

/**
 * A shell's own actions, added to the bar of each page under it (sheets and modals keep their
 * own): Matter's sidebar toggle on a stack's first page, and Search and New chat in the toolbar,
 * while its pages' bars sit in the iPhone Duo's vertical bar.
 */
export interface ShellBarItems {
  readonly leading: ReadonlyArray<NativeStackHeaderItem>;
  readonly toolbar: ReadonlyArray<NativeStackHeaderItem>;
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
 * UIKit's gap before the blank item that holds a sliding bar's trailing items still. The bar is that
 * much wider while it slides, past the window's edge.
 */
export const BAR_SLIDE_GAP = 12;

/**
 * The flat Duo held upright, where the page's whole bar rides the sidebar's edge while the shell's
 * toggle and the window's trailing edge stay put: the title keeps clear of the toggle only as far
 * as the edge has yet to pass it, and the trailing items hold still while the bar slides.
 */
export const BarSlideContext = createContext<{
  readonly open: boolean;
  readonly sliding: boolean;
  readonly edge: SharedValue<number>;
} | null>(null);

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
