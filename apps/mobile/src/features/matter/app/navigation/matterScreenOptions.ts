import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";
import { Platform } from "react-native";

import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../../../native/native-glass";
import { nativeHeaderScrollEdgeEffects } from "../../../../native/scrollEdgeEffects";
import { MatterColors } from "../ui/tokens";

const GLASS_BAR = {
  headerShown: true,
  headerTransparent: NATIVE_LIQUID_GLASS_SUPPORTED,
  headerShadowVisible: false,
  headerBackButtonDisplayMode: "minimal",
  scrollEdgeEffects: NATIVE_LIQUID_GLASS_SUPPORTED
    ? nativeHeaderScrollEdgeEffects(Platform.OS, Platform.Version)
    : undefined,
} satisfies NativeStackNavigationOptions;

/** A tab's root: the system large title, collapsing into the bar as the content scrolls. */
export function rootPageOptions(title: string, grouped = true): NativeStackNavigationOptions {
  return {
    ...GLASS_BAR,
    title,
    headerLargeTitle: true,
    contentStyle: {
      backgroundColor: grouped ? MatterColors.groupedBackground : MatterColors.background,
    },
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
