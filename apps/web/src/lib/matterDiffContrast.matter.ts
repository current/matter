import { getResolvedOrResolveTheme, registerCustomTheme, type DiffsTheme } from "@pierre/diffs";

/** pierre-dark with every syntax color lightened until it reads on every dark code surface. */
export const MATTER_READABLE_DARK_THEME_NAME = "matter-dark";

const MIN_CONTRAST = 4.5;
// The lightest dark code surface is a changed word on an added line (#103d2d on the card,
// luminance 0.036), rounded up for margin. Like t3-light's floor, it assumes the default
// Contrast setting.
const LIGHTEST_SURFACE_LUMINANCE = 0.04;

function channelLuminance(channel: number): number {
  const value = channel / 255;
  return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function contrastOnDarkCode(rgb: readonly [number, number, number]): number {
  const [r, g, b] = rgb.map(channelLuminance) as [number, number, number];
  return (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05) / (LIGHTEST_SURFACE_LUMINANCE + 0.05);
}

/** Lightens a #rrggbb(aa) color toward white, which keeps its hue, until it reads on dark code. */
export function readableOnDarkCode(color: string, minContrast = MIN_CONTRAST): string {
  const match = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(color);
  if (!match) return color;
  let rgb = [0, 2, 4].map((start) => Number.parseInt(match[1]!.slice(start, start + 2), 16)) as [
    number,
    number,
    number,
  ];
  if (contrastOnDarkCode(rgb) >= minContrast) return color;
  while (contrastOnDarkCode(rgb) < minContrast) {
    rgb = rgb.map((channel) => Math.ceil(channel + (255 - channel) * 0.04)) as [
      number,
      number,
      number,
    ];
  }
  return `#${rgb.map((channel) => channel.toString(16).padStart(2, "0")).join("")}${match[2] ?? ""}`;
}

// pierre-dark's greys differ only in lightness and would merge at one floor, so each lighter
// grey goes a step further, keeping its order: punctuation under comments under parameters.
const FURTHER_MIN_CONTRAST = new Map([
  ["#737373", 5.5],
  ["#a3a3a3", 6.5],
]);

/** The matter-dark color for a pierre-dark syntax color. */
export function readableDarkSyntaxColor(color: string): string {
  return readableOnDarkCode(color, FURTHER_MIN_CONTRAST.get(color.toLowerCase()) ?? MIN_CONTRAST);
}

type ZedTheme = NonNullable<DiffsTheme["zed"]>;

function withReadableSyntax(theme: ZedTheme): ZedTheme {
  const syntax = Object.fromEntries(
    Object.entries(theme.style.syntax ?? {}).map(([scope, style]) => [
      scope,
      typeof style === "string"
        ? readableDarkSyntaxColor(style)
        : style.color
          ? { ...style, color: readableDarkSyntaxColor(style.color) }
          : style,
    ]),
  );
  return { ...theme, name: MATTER_READABLE_DARK_THEME_NAME, style: { ...theme.style, syntax } };
}

// Native Mac only (`matter/shell.ts` sets the attribute outside tests), so upstream's tests and
// any host without the Matter shell keep pierre-dark.
export function matterDiffThemeName<Name extends string>(
  name: Name,
): Name | typeof MATTER_READABLE_DARK_THEME_NAME {
  return name === "pierre-dark" &&
    typeof document !== "undefined" &&
    document.documentElement.dataset.matterNative !== undefined
    ? MATTER_READABLE_DARK_THEME_NAME
    : name;
}

// Pierre colours a file header's counts with the bright marker colours (+ was 3.2:1 on a light
// header) and has no variables for the counts alone; `matter/native-contrast.css` sets these.
export const MATTER_DIFF_COUNTS_CSS =
  "[data-additions-count]{color:var(--matter-diff-additions-ink,var(--diffs-addition-base))}" +
  "[data-deletions-count]{color:var(--matter-diff-deletions-ink,var(--diffs-deletion-base))}";

// Themes resolve on the main thread and reach the diff workers already resolved.
registerCustomTheme(
  MATTER_READABLE_DARK_THEME_NAME,
  async () => {
    const base = await getResolvedOrResolveTheme("pierre-dark", "highlights");
    if (!base.zed) throw new Error("pierre-dark has no Highlights palette");
    return withReadableSyntax(base.zed);
  },
  "zed",
);
