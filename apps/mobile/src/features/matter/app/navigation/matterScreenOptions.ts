import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";
import { Platform } from "react-native";

import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../../../native/native-glass";
import { nativeHeaderScrollEdgeEffects } from "../../../../native/scrollEdgeEffects";
import { MatterColors, PAGE_COLUMN, useLayoutMargin } from "../ui/tokens";
import { usePageWidthPick, useShellLayout } from "./useShellLayout";

const GLASS_BAR = {
  headerShown: true,
  headerTransparent: NATIVE_LIQUID_GLASS_SUPPORTED,
  headerShadowVisible: false,
  headerBackButtonDisplayMode: "minimal",
  // Content scrolled under the bar's glass fades out softly, as in iOS 26's own apps; the automatic
  // edge draws a hard band with a hairline, the classic bar this app replaced.
  scrollEdgeEffects: NATIVE_LIQUID_GLASS_SUPPORTED
    ? { ...nativeHeaderScrollEdgeEffects(Platform.OS, Platform.Version), top: "soft" }
    : undefined,
} satisfies NativeStackNavigationOptions;

/**
 * Whether pages here take the system large title. A page wider than its column centres it
 * (`readableColumn`), and the title then sits inline over it, as an iPad detail pane's does: a
 * large title would hang off the column's leading edge.
 */
export function useLargeTitle(): boolean {
  const column = PAGE_COLUMN + 2 * useLayoutMargin();
  const layout = useShellLayout();
  // In Duo landscape the sidebar slides over an anchored full-width navigation bar; flipping to a
  // large title + stacked search bar hides the title and search icon behind the open sidebar.
  const anchored = layout.split && layout.collapsible && layout.rail !== null;
  return usePageWidthPick((width) => !anchored && width <= column);
}

/**
 * A tab's root: the system large title (`useLargeTitle`), collapsing into the bar as the content
 * scrolls.
 */
export function rootPageOptions(
  title: string,
  large: boolean,
  grouped = true,
): NativeStackNavigationOptions {
  return {
    ...GLASS_BAR,
    title,
    headerLargeTitle: large,
    contentStyle: {
      backgroundColor: grouped ? MatterColors.groupedBackground : MatterColors.background,
    },
  };
}

/**
 * A page's own search field, for its route's options: set only from the screen's effect, it can land
 * after the push and leave the first row under it. The screen adds what the field does. A page wider
 * than its column takes it on the bar's trailing edge, since a stacked one would hang off the column.
 */
export function searchFieldOptions(
  placeholder: string,
  large: boolean,
): NonNullable<NativeStackNavigationOptions["headerSearchBarOptions"]> {
  return {
    placement: large ? "stacked" : "integrated",
    placeholder,
    hideWhenScrolling: true,
    allowToolbarIntegration: false,
    autoCapitalize: "none",
  };
}

/** A pushed page: an inline title and a back chevron. */
export function pageOptions(title: string, grouped = true): NativeStackNavigationOptions {
  return {
    ...GLASS_BAR,
    title,
    headerLargeTitle: false,
    contentStyle: {
      backgroundColor: grouped ? MatterColors.groupedBackground : MatterColors.background,
    },
  };
}

/** A form sheet with a grabber: medium first, large on a drag. */
export function sheetOptions(title: string): NativeStackNavigationOptions {
  return {
    ...GLASS_BAR,
    title,
    headerLargeTitle: false,
    headerBackVisible: false,
    presentation: "formSheet",
    sheetGrabberVisible: true,
    sheetAllowedDetents: [0.62, 1],
    sheetPrefersHorizontalBars: true,
    gestureEnabled: true,
    contentStyle: { backgroundColor: MatterColors.groupedBackground },
  } as NativeStackNavigationOptions;
}
