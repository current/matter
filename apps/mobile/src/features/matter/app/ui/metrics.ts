import { themeAccentWithContrast } from "../../../../lib/mobileTheme";

/** UIKit widens the readable margin from 16pt to 20pt on 414pt-wide phones and up (Plus, Max). */
export const MATTER_WIDE_MARGIN_WIDTH = 414;

export function layoutMarginForWidth(width: number): number {
  return width >= MATTER_WIDE_MARGIN_WIDTH ? 20 : 16;
}

/**
 * The surfaces tinted words and glyphs sit on: background, grouped background, grouped cell,
 * and in dark the elevated cell of a sheet (secondary and tertiary grouped backgrounds).
 */
const TINT_SURFACES = {
  light: ["#ffffff", "#f2f2f7"],
  dark: ["#000000", "#1c1c1e", "#2c2c2e"],
} as const;

/**
 * tertiarySystemFill (rgba(118,118,128,0.12) light, 0.24 dark) composited over those surfaces:
 * the capsule a tinted button draws its words on.
 */
const TINTED_FILL_SURFACES = {
  light: ["#efeff0", "#e3e3e9"],
  dark: ["#1c1c1f", "#323236", "#3e3e42"],
} as const;

/** A tinted fill that carries white words (a sent bubble in a bot's chat): white must read on it. */
const WHITE_WORDS_SURFACES = { light: ["#ffffff"], dark: ["#ffffff"] } as const;

// Every tinted row asks on each render and the search steps through OKLCH, so keep the answers.
const readableTints = new Map<string, string>();

/**
 * The theme accent as UIKit's dynamic tint does it: unchanged where it already reads at 4.5:1,
 * otherwise only its lightness moves (lighter in dark, as systemBlue's dark variant is).
 */
export function readableTint(
  tint: string,
  scheme: "light" | "dark",
  on: "surface" | "tintedFill" | "whiteWords" = "surface",
): string {
  const key = `${scheme}:${on}:${tint}`;
  let readable = readableTints.get(key);
  if (readable === undefined) {
    const surfaces =
      on === "surface"
        ? TINT_SURFACES[scheme]
        : on === "tintedFill"
          ? TINTED_FILL_SURFACES[scheme]
          : WHITE_WORDS_SURFACES[scheme];
    readable = themeAccentWithContrast(tint, surfaces);
    readableTints.set(key, readable);
  }
  return readable;
}

/** Vertical slop that grows a control drawn shorter than 44pt to a 44pt target. */
export function hitSlopFor(height: number): number {
  return Math.max(0, Math.ceil((44 - height) / 2));
}
