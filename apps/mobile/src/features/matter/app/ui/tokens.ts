import { PlatformColor, useWindowDimensions, type ColorValue } from "react-native";

import { useControlTheme } from "../../../../components/ui/useControlTheme";

/** UIKit's semantic colors. They follow the app's light/dark choice, which sets the scheme. */
export const MatterColors = {
  label: PlatformColor("label"),
  secondaryLabel: PlatformColor("secondaryLabel"),
  tertiaryLabel: PlatformColor("tertiaryLabel"),
  quaternaryLabel: PlatformColor("quaternaryLabel"),
  placeholder: PlatformColor("placeholderText"),
  background: PlatformColor("systemBackground"),
  groupedBackground: PlatformColor("systemGroupedBackground"),
  groupedCell: PlatformColor("secondarySystemGroupedBackground"),
  separator: PlatformColor("separator"),
  fill: PlatformColor("tertiarySystemFill"),
  secondaryFill: PlatformColor("quaternarySystemFill"),
  green: PlatformColor("systemGreen"),
  orange: PlatformColor("systemOrange"),
  red: PlatformColor("systemRed"),
  blue: PlatformColor("systemBlue"),
  indigo: PlatformColor("systemIndigo"),
  gray: PlatformColor("systemGray"),
  white: "#ffffff",
} as const satisfies Record<string, ColorValue>;

export type MatterColorName = keyof typeof MatterColors;

/** The user's theme accent, so the theme picker still means something here. */
export function useMatterTint(): string {
  return useControlTheme().colors["--color-primary"];
}

/** UIKit layout metrics. */
export const MatterSpace = {
  /** Smallest tappable size. */
  hit: 44,
  rowMinHeight: 44,
  rowVertical: 11,
  sectionGap: 35,
  groupRadius: 26,
  iconTile: 29,
  iconTileRadius: 7,
} as const;

/** Readable regular-width layouts start where iPad's layout margins widen. */
export const MATTER_REGULAR_WIDTH = 700;

/** 16pt on compact widths, 20pt at regular width, as UIKit's readable margins. */
export function useLayoutMargin(): number {
  return useWindowDimensions().width >= MATTER_REGULAR_WIDTH ? 20 : 16;
}
