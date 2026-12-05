import { PlatformColor, useWindowDimensions, type ColorValue } from "react-native";

import { useControlTheme } from "../../../../components/ui/useControlTheme";
import { useMatterTextScale } from "../../kit/useMatterTextScale";
import { layoutMarginForWidth, readableTint } from "./metrics";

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

/**
 * The user's theme accent for tinted words and glyphs (actions, checks, tab bar), lightened in
 * dark only as far as 4.5:1 on grouped cells needs, so the theme picker still means something.
 */
export function useMatterTint(): string {
  const theme = useControlTheme();
  return readableTint(theme.colors["--color-primary"], theme.colorScheme);
}

/** The accent for words on a tinted button's tertiarySystemFill capsule, at 4.5:1 on it. */
export function useMatterTintOnFill(): string {
  const theme = useControlTheme();
  return readableTint(theme.colors["--color-primary"], theme.colorScheme, "tintedFill");
}

/** The accent unchanged, for fills that carry white words (a filled button). */
export function useMatterTintFill(): string {
  return useControlTheme().colors["--color-primary"];
}

/**
 * How much glyphs, tiles and dots beside Dynamic Type text grow: 1 up to the default size,
 * capped at 2x as SF Symbols' own accessibility scaling is.
 */
export function useMatterGlyphScale(): number {
  return useMatterTextScale(2);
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

/**
 * How far a page's empty state sits below its title: about the middle of what the bar leaves,
 * as the system's ContentUnavailableView sits, on any screen height.
 */
export function emptyPageTop(windowHeight: number): number {
  return Math.max(24, Math.round(windowHeight / 2 - 160));
}

/** Readable regular-width layouts start where iPad's layout margins widen. */
export const MATTER_REGULAR_WIDTH = 700;

/** Body text is 28pt at AX1 against 17pt by default. */
const MATTER_ACCESSIBILITY_FONT_SCALE = 1.6;

/** The accessibility text sizes (AX1 and up), where UIKit stacks what sat side by side. */
export function useAccessibilityTextSize(): boolean {
  return useWindowDimensions().fontScale >= MATTER_ACCESSIBILITY_FONT_SCALE;
}

/** UIKit's layout margins: 16pt on phones under 414pt wide, 20pt from there and on iPad. */
export function useLayoutMargin(): number {
  return layoutMarginForWidth(useWindowDimensions().width);
}
