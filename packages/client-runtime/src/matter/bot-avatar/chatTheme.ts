import type { MatterBotAvatar } from "@t3tools/contracts/matterNativeBots";

import { COLORS } from "./colors.ts";

export interface MatterBotChatAccent {
  readonly bubble: string;
  readonly bubbleHover: string;
  readonly ink: "#ffffff" | "#141416";
  readonly softTint: string;
}

export interface MatterBotChatTheme {
  readonly light: MatterBotChatAccent;
  readonly dark: MatterBotChatAccent;
}

export type MatterBotChatThemeInput =
  | MatterBotAvatar
  | string
  | { readonly ink?: string | null | undefined; readonly color?: string | null | undefined }
  | null
  | undefined;

export interface MatterBotChatThemeCssVars {
  readonly "--mbc-accent": string;
  readonly "--mbc-accent-hover": string;
  readonly "--mbc-accent-ink": "#ffffff" | "#141416";
  readonly "--mbc-accent-tint": string;
  readonly "--mbc-accent-dark": string;
  readonly "--mbc-accent-dark-hover": string;
  readonly "--mbc-accent-dark-ink": "#ffffff" | "#141416";
  readonly "--mbc-accent-dark-tint": string;
}

interface Rgb {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

const WHITE_INK = "#ffffff" as const;
const DARK_INK = "#141416" as const;
const WHITE_RGB: Rgb = { r: 255, g: 255, b: 255 };
const DARK_INK_RGB: Rgb = { r: 20, g: 20, b: 22 };
const MIN_AA_CONTRAST = 4.5;
// Only genuinely light/yellow fills (relative luminance >= 0.385) take dark ink.
// Saturated mid-tones like teal, green, and orange deepen slightly to keep crisp white text.
const DARK_INK_LUMINANCE_THRESHOLD = 0.385;

const NEUTRAL_THEME: MatterBotChatTheme = {
  light: {
    bubble: "#222222",
    bubbleHover: "#36363a",
    ink: WHITE_INK,
    softTint: "rgba(34, 34, 38, 0.22)",
  },
  dark: {
    bubble: "#3c3c3c",
    bubbleHover: "#4d4d52",
    ink: WHITE_INK,
    softTint: "rgba(245, 245, 247, 0.24)",
  },
};

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function parseHex(raw: string): Rgb | null {
  const trimmed = raw.trim();
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/iu.exec(trimmed);
  if (!match) return null;
  const digits = match[1]!;
  const hex =
    digits.length === 3
      ? `${digits[0]}${digits[0]}${digits[1]}${digits[1]}${digits[2]}${digits[2]}`
      : digits;
  return {
    r: Number.parseInt(hex.slice(0, 2), 16),
    g: Number.parseInt(hex.slice(2, 4), 16),
    b: Number.parseInt(hex.slice(4, 6), 16),
  };
}

function toHex(rgb: Rgb): string {
  const byte = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, "0");
  return `#${byte(rgb.r)}${byte(rgb.g)}${byte(rgb.b)}`;
}

function rgbToHsl(rgb: Rgb): { h: number; s: number; l: number } {
  const r = rgb.r / 255;
  const g = rgb.g / 255;
  const b = rgb.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const delta = max - min;
  if (delta === 0) return { h: 0, s: 0, l };
  const s = l > 0.5 ? delta / (2 - max - min) : delta / (max + min);
  let h = 0;
  if (max === r) h = ((g - b) / delta + (g < b ? 6 : 0)) / 6;
  else if (max === g) h = ((b - r) / delta + 2) / 6;
  else h = ((r - g) / delta + 4) / 6;
  return { h, s, l };
}

function hueToRgb(p: number, q: number, t: number): number {
  let n = t;
  if (n < 0) n += 1;
  if (n > 1) n -= 1;
  if (n < 1 / 6) return p + (q - p) * 6 * n;
  if (n < 1 / 2) return q;
  if (n < 2 / 3) return p + (q - p) * (2 / 3 - n) * 6;
  return p;
}

function hslToRgb(h: number, s: number, l: number): Rgb {
  if (s === 0) {
    const channel = Math.round(clamp01(l) * 255);
    return { r: channel, g: channel, b: channel };
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return {
    r: Math.round(clamp01(hueToRgb(p, q, h + 1 / 3)) * 255),
    g: Math.round(clamp01(hueToRgb(p, q, h)) * 255),
    b: Math.round(clamp01(hueToRgb(p, q, h - 1 / 3)) * 255),
  };
}

function linearChannel(channel: number): number {
  const srgb = channel / 255;
  return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(rgb: Rgb): number {
  return (
    0.2126 * linearChannel(rgb.r) + 0.7152 * linearChannel(rgb.g) + 0.0722 * linearChannel(rgb.b)
  );
}

function contrastRatio(a: Rgb, b: Rgb): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}

function ensureReadableAccent(
  h: number,
  s: number,
  initialL: number,
): {
  rgb: Rgb;
  l: number;
  ink: "#ffffff" | "#141416";
} {
  let l = clamp01(initialL);
  let rgb = hslToRgb(h, s, l);
  const whiteCr = contrastRatio(rgb, WHITE_RGB);
  if (whiteCr >= MIN_AA_CONTRAST) return { rgb, l, ink: WHITE_INK };
  const lum = relativeLuminance(rgb);
  const darkCr = contrastRatio(rgb, DARK_INK_RGB);
  if (lum >= DARK_INK_LUMINANCE_THRESHOLD && darkCr >= MIN_AA_CONTRAST) {
    return { rgb, l, ink: DARK_INK };
  }

  // Saturated/mid-tone fills (teal, green, orange, cyan) deepen slightly along the same hue until
  // crisp white ink reaches WCAG AA (>= 4.5:1) instead of falling back to black text.
  while (l > 0.05 && contrastRatio(rgb, WHITE_RGB) < MIN_AA_CONTRAST) {
    l = clamp01(l - 0.006);
    rgb = hslToRgb(h, s, l);
  }
  return { rgb, l, ink: WHITE_INK };
}

function deriveAccent(base: Rgb, mode: "light" | "dark"): MatterBotChatAccent {
  const hsl = rgbToHsl(base);
  const isNeutral = hsl.s < 0.06;

  let s = hsl.s;
  let l = hsl.l;

  if (mode === "light") {
    // Keep very light colors visible against light chat surfaces.
    if (l > 0.86) l = 0.86;
    if (!isNeutral && l < 0.16) l = 0.16;
  } else {
    // Soften high-luminance neon tones slightly and lift very dark tones off dark surfaces.
    if (!isNeutral) s = Math.min(s, 0.86);
    if (l > 0.62) l = 0.56 + (l - 0.62) * 0.42;
    if (l < 0.28) l = 0.28;
  }

  const resolved = ensureReadableAccent(hsl.h, s, l);
  const hoverL =
    mode === "light"
      ? resolved.l < 0.22
        ? clamp01(resolved.l + 0.07)
        : clamp01(resolved.l - 0.06)
      : resolved.l > 0.72
        ? clamp01(resolved.l - 0.06)
        : clamp01(resolved.l + 0.07);
  const hoverRgb = hslToRgb(hsl.h, s, hoverL);
  const tintAlpha = mode === "light" ? 0.3 : 0.4;

  return {
    bubble: toHex(resolved.rgb),
    bubbleHover: toHex(hoverRgb),
    ink: resolved.ink,
    softTint: `rgba(${resolved.rgb.r}, ${resolved.rgb.g}, ${resolved.rgb.b}, ${tintAlpha})`,
  };
}

function resolveColorInput(input: MatterBotChatThemeInput): Rgb | null {
  if (input === null || input === undefined) return null;

  let raw: string | null = null;
  if (typeof input === "string") {
    raw = input;
  } else if ("kind" in input) {
    if (input.kind !== "mascot") return null;
    raw = input.color;
  } else {
    raw = input.ink ?? input.color ?? null;
  }

  if (raw === null) return null;
  const normalized = raw.trim().toLowerCase();
  if (normalized.length === 0 || normalized === "black" || normalized === "white") return null;

  const preset = COLORS.find((entry) => entry.id === normalized);
  if (preset) {
    // Chromatic presets use their rich saturated `dark` token as the bubble base (e.g. violet
    // `#804EE0`, blue `#0E74E0`) so user bubbles stay vibrant and crisp instead of pastel.
    return parseHex(preset.dark);
  }

  const parsed = parseHex(normalized);
  if (!parsed) return null;

  // Treat near-pure black/white custom hexes as neutral so dark mode never renders blinding white
  // or invisible black bubbles.
  const { s, l } = rgbToHsl(parsed);
  if (s < 0.05 && (l < 0.06 || l > 0.94)) return null;
  return parsed;
}

/**
 * Derive light-mode and dark-mode 1:1 bot chat accents (user bubble fill, primary composer button
 * fill/hover, WCAG-contrast-safe foreground ink, and translucent focus tint) from a bot's avatar
 * color or custom hex.
 */
export function matterBotChatTheme(input: MatterBotChatThemeInput): MatterBotChatTheme {
  const base = resolveColorInput(input);
  if (base === null) return NEUTRAL_THEME;
  return {
    light: deriveAccent(base, "light"),
    dark: deriveAccent(base, "dark"),
  };
}

/** CSS custom properties applied on `[data-matter-bot-presentation]` to theme a 1:1 bot chat. */
export function matterBotChatThemeCssVars(
  input: MatterBotChatThemeInput,
): MatterBotChatThemeCssVars {
  const theme = matterBotChatTheme(input);
  return {
    "--mbc-accent": theme.light.bubble,
    "--mbc-accent-hover": theme.light.bubbleHover,
    "--mbc-accent-ink": theme.light.ink,
    "--mbc-accent-tint": theme.light.softTint,
    "--mbc-accent-dark": theme.dark.bubble,
    "--mbc-accent-dark-hover": theme.dark.bubbleHover,
    "--mbc-accent-dark-ink": theme.dark.ink,
    "--mbc-accent-dark-tint": theme.dark.softTint,
  };
}
