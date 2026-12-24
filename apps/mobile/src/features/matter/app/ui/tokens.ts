import {
  Platform,
  DynamicColorIOS,
  PlatformColor,
  StyleSheet,
  useWindowDimensions,
  type ColorValue,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useControlTheme } from "../../../../components/ui/useControlTheme";
import { DEFAULT_MOBILE_THEME_ID } from "../../../../lib/mobileTheme";
import { useNativeLayoutMetrics } from "../../../../native/native-layout-metrics";
import { useMatterTextScale } from "../../kit/useMatterTextScale";
import { layoutMarginForWidth, readableTint } from "./metrics";

/**
 * One ink of the Mac's (matter/ink.css, native-contrast.css, timeline-sidebar.css) in both schemes;
 * Increase Contrast takes the second pair.
 */
const ink = (light: string, dark: string, highContrastLight = light, highContrastDark = dark) =>
  DynamicColorIOS({ light, dark, highContrastLight, highContrastDark });

const SECONDARY_INK =
  Platform.OS === "android"
    ? PlatformColor("?android:attr/textColorSecondary")
    : ink("#64646F", "#A1A1A1", "#3F3F46", "#D4D4D8");

/**
 * Grounds, fills and hairlines are UIKit's; inks and state colors are the Mac's. Green works, orange
 * (the Mac's amber) needs you, red failed: those three light a mark or a glyph, and words in the
 * same meaning take `runningInk`, `needsInk` and `errorInk`, 4.5:1 or more on every ground here.
 * Nothing else has a hue. They follow the app's light/dark choice, which sets the scheme.
 */
export const MatterColors =
  Platform.OS === "android"
    ? ({
        label: PlatformColor("?android:attr/textColorPrimary"),
        secondaryLabel: PlatformColor("?android:attr/textColorSecondary"),
        secondaryInk: PlatformColor("?android:attr/textColorSecondary"),
        errorInk: PlatformColor("?android:attr/colorError", "@android:color/holo_red_dark"),
        needsInk: "#C65D00",
        runningInk: "#198754",
        needsTint: "rgba(217, 119, 6, 0.15)",
        errorTint: "rgba(251, 44, 54, 0.13)",
        runningTint: "rgba(0, 188, 125, 0.14)",
        needsFill: "#B45309",
        needsFillInk: "#ffffff",
        dangerFill: "#C9252D",
        tertiaryLabel: PlatformColor("?android:attr/textColorTertiary"),
        quaternaryLabel: PlatformColor("?android:attr/textColorHint"),
        placeholder: PlatformColor("?android:attr/textColorHint"),
        background: PlatformColor("?android:attr/colorBackground"),
        groupedBackground: PlatformColor("?android:attr/colorBackground"),
        groupedCell: PlatformColor(
          "?android:attr/colorBackgroundFloating",
          "?android:attr/colorBackground",
        ),
        sidebar: PlatformColor("?android:attr/colorBackground"),
        separator: "#80808055",
        fill: "#80808028",
        secondaryFill: "#8080801F",
        green: "#198754",
        orange: "#C65D00",
        red: "#D32F2F",
        blue: "#1976D2",
        ink: PlatformColor("?android:attr/textColorPrimary"),
        indigo: "#5856D6",
        gray: "#757575",
        white: "#ffffff",
        pressed: "#80808044",
      } as const)
    : ({
        pressed: PlatformColor("systemGray4"),
        label: PlatformColor("label"),
        /** The Mac's secondary ink. UIKit's secondaryLabel is 3.1:1 on a grouped page in light. */
        secondaryLabel: SECONDARY_INK,
        /** The same ink, under the name it had while `secondaryLabel` was UIKit's. */
        secondaryInk: SECONDARY_INK,
        /** Words that say something failed, and destructive words. */
        errorInk: ink("#C10007", "#FF6467"),
        /** Words that say something waits on you. */
        needsInk: ink("#9A5200", "#FBBF24"),
        /** Words that say something runs. */
        runningInk: ink("#007A55", "#00D492"),
        /** The quiet ground of a tile or pill whose glyph or words take the ink of the same name. */
        needsTint: "rgba(217, 119, 6, 0.15)",
        errorTint: "rgba(251, 44, 54, 0.13)",
        runningTint: "rgba(0, 188, 125, 0.14)",
        /** A count of what waits on you, and the words on it. */
        needsFill: ink("#B45309", "#FBBF24"),
        needsFillInk: ink("#FFFFFF", "#1C1917"),
        /** Behind white words on a destructive button. */
        dangerFill: "#C9252D",
        tertiaryLabel: PlatformColor("tertiaryLabel"),
        quaternaryLabel: PlatformColor("quaternaryLabel"),
        placeholder: ink("#71717B", "#8E8E93"),
        background: PlatformColor("systemBackground"),
        groupedBackground: PlatformColor("systemGroupedBackground"),
        groupedCell: PlatformColor("secondarySystemGroupedBackground"),
        /** The sidebar's ground, as UIKit's sidebars take it. */
        sidebar: PlatformColor("secondarySystemBackground"),
        separator: PlatformColor("separator"),
        fill: PlatformColor("tertiarySystemFill"),
        secondaryFill: PlatformColor("quaternarySystemFill"),
        green: ink("#007A55", "#00D492"),
        orange: ink("#D97706", "#FBBF24"),
        red: ink("#FB2C36", "#FB414A"),
        blue: PlatformColor("systemBlue"),
        /** The mark's ink, for marks no theme colours: the unread dot, a found message's ring. */
        ink: ink("#1A1A1C", "#EDEDEF"),
        indigo: PlatformColor("systemIndigo"),
        gray: PlatformColor("systemGray"),
        white: "#ffffff",
      } as const satisfies Record<string, ColorValue>);

export type MatterColorName = keyof typeof MatterColors;

/**
 * The tiles that lead the sections opening Settings, in the Mac's hues (native-mac.css, `--tile`):
 * white reads on each in both schemes. Rows inside a page take the quiet tile, with no hue.
 */
export const MatterTile = {
  gray: "#818187",
  violet: "#8353E8",
  green: "#22B95D",
  red: "#F43C5D",
  blue: "#1384EC",
  amber: "#F9950B",
  graphite: "#38383B",
} as const;

const TILE_FOR_COLOR = new Map<ColorValue, string>([
  [MatterColors.green, MatterTile.green],
  [MatterColors.orange, MatterTile.amber],
  [MatterColors.red, MatterTile.red],
  [MatterColors.blue, MatterTile.blue],
  [MatterColors.indigo, MatterTile.violet],
  [MatterColors.gray, MatterTile.gray],
]);

/** A tile named by a state color takes the hue of that name, since white doesn't read on the mark. */
export function tileFill(color: ColorValue): ColorValue {
  return TILE_FOR_COLOR.get(color) ?? color;
}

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

/** The accent unchanged, for fills (a filled button). Words and glyphs on it take `useMatterFillInk`. */
export function useMatterTintFill(): string {
  return useControlTheme().colors["--color-primary"];
}

/** Words, glyphs and spinners on `useMatterTintFill`. The default's fill is near-white in dark, so never white. */
export function useMatterFillInk(): string {
  return useControlTheme().colors["--color-primary-foreground"];
}

/** A switch's on track: a chosen theme's accent, else the system's green (undefined). */
export function useMatterSwitchTrack(): { true: string | undefined; false: undefined } {
  const tint = useMatterTint();
  return {
    true: useControlTheme().themeId === DEFAULT_MOBILE_THEME_ID ? undefined : tint,
    false: undefined,
  };
}

/** Pins over someone's design, where an ink mark would vanish: the web canvas's markup pink (matter/ink.css). */
export function useMatterMarkup(): { readonly fill: string; readonly ink: string } {
  const fill = useMatterTintFill();
  const ink = useMatterFillInk();
  return useControlTheme().themeId === DEFAULT_MOBILE_THEME_ID
    ? { fill: "#D0007B", ink: "#FFFFFF" }
    : { fill, ink };
}

/**
 * How much glyphs, tiles and dots beside Dynamic Type text grow: 1 up to the default size,
 * capped at 2x as SF Symbols' own accessibility scaling is.
 */
export function useMatterGlyphScale(): number {
  return useMatterTextScale(2);
}

/**
 * Corners, stepped as the Mac's are (6 item, 7 control, 10 popup, 13 card) and scaled for touch.
 * All are continuous; an inner corner is the outer one less the gap between them.
 */
export const MatterRadius = {
  /** A 29pt icon tile. */
  tile: 7,
  /** A button, a field or a chip in a card that isn't a capsule. */
  control: 10,
  /** A selected or pressed row's pill, a well of code. */
  item: 12,
  /** A card in a chat or on a page. */
  card: 18,
  /** A grouped section, UIKit's own. */
  group: 26,
} as const;

/** UIKit layout metrics. */
export const MatterSpace = {
  /** Smallest tappable size. */
  hit: 44,
  rowMinHeight: 44,
  rowVertical: 11,
  sectionGap: 35,
  groupRadius: MatterRadius.group,
  iconTile: 29,
  iconTileRadius: MatterRadius.tile,
} as const;

/** The line between rows, an inner edge of a card, a rule: one device pixel of UIKit's separator. */
export const MATTER_HAIRLINE = {
  height: StyleSheet.hairlineWidth,
  backgroundColor: MatterColors.separator,
} as const;

/** What a native menu's symbols need: a plain colour, the label's or UIKit's destructive red. */
export function menuTint(dark: boolean, destructive = false): string {
  if (destructive) return dark ? "#FF453A" : "#FF3B30";
  return dark ? "#FFFFFF" : "#000000";
}

/**
 * How far a page's empty state sits below its title: about the middle of what the bar leaves,
 * as the system's ContentUnavailableView sits, on any screen height.
 */
export function emptyPageTop(windowHeight: number): number {
  return Math.max(24, Math.round(windowHeight / 2 - 160));
}

/** Onboarding and empty states keep to this measure at any width, as a form sheet's content does. */
export const READABLE_COLUMN = 480;

/**
 * The transcript's measure, which grouped pages keep their sections to. Every page on the iPhone
 * Duo fills it (beside the icon rail its page is 799pt), so the words start under the title, which
 * iOS 26 sets on the bar's leading edge at regular width; iPad centres it in wider pages.
 */
export const PAGE_COLUMN = 780;

/** A moving column needs its leading and trailing edges to track the same pane throughout. */
export function useChatColumn() {
  const metrics = useNativeLayoutMetrics();
  return metrics?.hasHinge && metrics.verticalBarEdge === "right"
    ? Math.max(PAGE_COLUMN, metrics.width)
    : PAGE_COLUMN;
}

/**
 * A grouped page's column: `PAGE_COLUMN` wide at most, plus its margins, centred in a wider page.
 * `inset` pads its content further in, as a section header's text sits over its rows' text.
 */
export function readableColumn(margins: PageMargins, inset = 0) {
  return {
    width: "100%",
    maxWidth: PAGE_COLUMN + margins.left + margins.right,
    alignSelf: "center",
    paddingLeft: margins.left + inset,
    paddingRight: margins.right + inset,
  } as const;
}

export interface PageMargins {
  readonly left: number;
  readonly right: number;
}

/**
 * A list's side margins: UIKit's layout margin, but none beside the iPhone Duo's vertical bar,
 * which UIKit counts as that side's margin: the system's lists, and the search field the
 * navigation bar stacks over ours, run up to it. A sheet, which doesn't reach the bar, keeps both.
 */
export function usePageMargins(): PageMargins {
  const margin = useLayoutMargin();
  const insets = useSafeAreaInsets();
  const bar = useNativeLayoutMetrics()?.verticalBarEdge ?? "none";
  return {
    left: bar === "left" && insets.left > 0 ? 0 : margin,
    right: bar === "right" && insets.right > 0 ? 0 : margin,
  };
}

/**
 * How far a reading column (the transcript, the composer) reaches into its margin beside the iPhone
 * Duo's vertical bar: UIKit counts the bar as that margin and starts the page's title on a bar on
 * the left, so the column's words start there, and end there beside a bar on the right, leaving
 * the same gutter to the bar's buttons on either side.
 */
export function useBarReach(): { readonly left: number; readonly right: number } {
  const margin = useLayoutMargin();
  const insets = useSafeAreaInsets();
  const bar = useNativeLayoutMetrics()?.verticalBarEdge ?? "none";
  return {
    left: bar === "left" && insets.left > 0 ? margin : 0,
    right: bar === "right" && insets.right > 0 ? margin : 0,
  };
}

export interface UnderBarReach {
  /** On the scroll view, which then reaches under the bar. */
  readonly frame: { readonly marginLeft: number; readonly marginRight: number };
  /** On its content, which still stops at the bar. */
  readonly content: { readonly paddingLeft: number; readonly paddingRight: number };
}

/**
 * A scroll view beside the iPhone Duo's vertical bar reaches under it, so the bar's empty gutter
 * still scrolls it, as UIKit's lists do; its text and controls stop at the bar.
 */
export function useUnderBarReach(): UnderBarReach {
  const insets = useSafeAreaInsets();
  const bar = useNativeLayoutMetrics()?.verticalBarEdge ?? "none";
  const left = bar === "left" ? insets.left : 0;
  const right = bar === "right" ? insets.right : 0;
  return {
    frame: { marginLeft: -left, marginRight: -right },
    content: { paddingLeft: left, paddingRight: right },
  };
}

/** Body text is 28pt at AX1 against 17pt by default. */
export const MATTER_ACCESSIBILITY_FONT_SCALE = 1.6;

/** The accessibility text sizes (AX1 and up), where UIKit stacks what sat side by side. */
export function useAccessibilityTextSize(): boolean {
  return useWindowDimensions().fontScale >= MATTER_ACCESSIBILITY_FONT_SCALE;
}

/** UIKit's layout margins: 16pt on phones under 414pt wide, 20pt from there and on iPad. */
export function useLayoutMargin(): number {
  return layoutMarginForWidth(useWindowDimensions().width);
}
