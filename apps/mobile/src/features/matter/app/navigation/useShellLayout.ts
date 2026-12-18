import { use } from "react";
import { Platform, useWindowDimensions } from "react-native";
import { useSafeAreaFrame, useSafeAreaInsets } from "react-native-safe-area-context";

import { useNativeLayoutMetrics } from "../../../../native/native-layout-metrics";
import { drawerWidthFor } from "../drawer/drawerMotion";
import { displayCornerRadius } from "../home/homeLayout";
import {
  PageContentWidthContext,
  ShellChromeContext,
  useSidebarMode,
  type ShellChrome,
  type SidebarMode,
} from "./shellChrome";
import {
  duoSpread,
  matterShellLayout,
  SIDEBAR_RAIL_WIDTH,
  tabletopCrease,
  tabletopDeck,
  type ShellLayout,
  verticalBarItemRoom,
} from "./shellLayout";

const IS_PAD = Platform.OS === "ios" && Platform.isPad;

/**
 * The shell's geometry for this window: sidebar or drawer, the Duo's rail and fold. Reads the
 * shell's own frame and safe area (`MatterShell` measures them), not the window's.
 */
export function useShellLayout(): ShellLayout {
  return matterShellLayout({
    window: useWindowDimensions(),
    frame: useSafeAreaFrame(),
    insets: useSafeAreaInsets(),
    isPad: IS_PAD,
    metrics: useNativeLayoutMetrics(),
    drawerWidth: drawerWidthFor,
    cornerRadius: displayCornerRadius,
  });
}

/**
 * The Duo's lower half in tabletop, crease included, for a view as tall as the window (a chat,
 * Home): what rests there stays below the crease, what is read stays above it. 0 otherwise.
 */
export function useTabletopDeck(): number {
  return tabletopDeck(useNativeLayoutMetrics(), useWindowDimensions());
}

/** The crease at the top of the tabletop deck, which nothing is drawn on; 0 otherwise. */
export function useTabletopCrease(): number {
  return tabletopCrease(useNativeLayoutMetrics(), useWindowDimensions());
}

/**
 * Where a two-half page splits on the Duo's inner display, in the page's own points, with the
 * page's length on that axis; null elsewhere. A page stands beside the Duo's rail, which the safe
 * area still counts, as `ShellSafeArea` reads it.
 */
export function useDuoSpread() {
  const spread = duoSpread(useNativeLayoutMetrics(), useWindowDimensions(), IS_PAD);
  const frame = useSafeAreaFrame();
  const insets = useSafeAreaInsets();
  if (!spread) return null;
  const vertical = spread.axis === "vertical";
  const offset = vertical ? frame.x + insets.left : frame.y;
  return {
    axis: spread.axis,
    start: spread.start - offset,
    end: spread.end - offset,
    length: vertical ? frame.width - insets.left - insets.right : frame.height,
  };
}

function pageWidthOf(chrome: ShellChrome | null, mode: SidebarMode, width: number): number {
  if (!chrome || mode === "drawer" || mode === "shut") return width;
  return width - (mode === "rail" ? SIDEBAR_RAIL_WIDTH : chrome.sidebarWidth);
}

/**
 * What a page makes of its width: the shell beside its sidebar or rail, or all of it over a drawer.
 * A fold re-renders the reader only when its pick changes.
 */
export function usePageWidthPick<T extends string | number | boolean>(
  pick: (width: number) => T,
): T {
  // Folding the Duo, the window (and with it the drawer) can arrive a render before the shell's
  // frame shrinks: a page that wide would drop its large title for that render.
  const width = Math.min(useSafeAreaFrame().width, useWindowDimensions().width);
  const chrome = use(ShellChromeContext);
  return useSidebarMode(chrome, (mode) => pick(pageWidthOf(chrome, mode, width)));
}

/** The page's width: the shell beside its sidebar or rail, or all of it over a drawer. */
export function usePageWidth(): number {
  return usePageWidthPick((width) => width);
}

/** Narrower than this, a page's bar can't fit its title beside the status block and three buttons. */
const ROOMY_STATUS_BAND = 480;

/** Home, Tasks, Pull Requests and Settings: the tab bar the Duo's vertical bar holds. */
const BAR_TAB_COUNT = 4;

/**
 * The Duo's upright status block leaves a narrow title room only for More. In its vertical bar,
 * the buttons share the space above the tab bar with the Island and its Live Activities.
 */
export function usePageBarCapacity(): number {
  const layout = useShellLayout();
  // While the sidebar's width slides the bar lays out for the width the page's content takes in the
  // slide's first frame (`PushRevealDrawer`): closing, its wide layout rides in with the page's edge.
  const slide = use(PageContentWidthContext);
  const pageNarrow = usePageWidthPick((width) => width < ROOMY_STATUS_BAND);
  const narrow = slide?.sliding ? slide.width < ROOMY_STATUS_BAND : pageNarrow;
  const chrome = use(ShellChromeContext);
  const room = verticalBarItemRoom(
    useNativeLayoutMetrics(),
    useWindowDimensions(),
    chrome?.barTabs ? BAR_TAB_COUNT : 0,
  );
  return layout.statusBand && narrow ? 0 : room;
}
