import { describe, expect, it } from "vite-plus/test";

import { COLORS, type MatterBotAvatarColor } from "./colors.ts";
import { matterBotChatTheme, matterBotChatThemeCssVars } from "./chatTheme.ts";

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace(/^#/u, "");
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ];
}

function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((channel) => {
    const s = channel / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

describe("matterBotChatTheme", () => {
  it("falls back to neutral surfaces when avatar is missing, invalid, black/white, or an image", () => {
    const expected = {
      light: {
        bubble: "#222222",
        bubbleHover: "#36363a",
        ink: "#ffffff",
        softTint: "rgba(34, 34, 38, 0.22)",
      },
      dark: {
        bubble: "#3c3c3c",
        bubbleHover: "#4d4d52",
        ink: "#ffffff",
        softTint: "rgba(245, 245, 247, 0.24)",
      },
    };

    expect(matterBotChatTheme(null)).toEqual(expected);
    expect(matterBotChatTheme(undefined)).toEqual(expected);
    expect(matterBotChatTheme("")).toEqual(expected);
    expect(matterBotChatTheme("not-a-color")).toEqual(expected);
    expect(matterBotChatTheme("black")).toEqual(expected);
    expect(matterBotChatTheme("white")).toEqual(expected);
    expect(matterBotChatTheme("#000000")).toEqual(expected);
    expect(matterBotChatTheme("#ffffff")).toEqual(expected);
    expect(matterBotChatTheme({ kind: "image", assetId: "asset-1" })).toEqual(expected);
  });

  it("guarantees WCAG AA (>= 4.5:1) ink contrast across every avatar preset in light and dark modes", () => {
    const presets: readonly MatterBotAvatarColor[] = [...COLORS.map((c) => c.id), "white"];
    for (const color of presets) {
      const theme = matterBotChatTheme({ kind: "mascot", shape: 1, color });
      expect(contrast(theme.light.bubble, theme.light.ink)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(theme.dark.bubble, theme.dark.ink)).toBeGreaterThanOrEqual(4.5);
      expect(theme.light.bubbleHover).not.toBe(theme.light.bubble);
      expect(theme.dark.bubbleHover).not.toBe(theme.dark.bubble);
      expect(theme.light.softTint).toMatch(/^rgba\(\d+, \d+, \d+, 0\.\d+\)$/u);
      expect(theme.dark.softTint).toMatch(/^rgba\(\d+, \d+, \d+, 0\.\d+\)$/u);
    }
  });

  it("gives saturated, teal, and dark bots crisp white ink and light/yellow bots dark ink", () => {
    for (const color of [
      "cyan",
      "green",
      "orange",
      "violet",
      "blue",
      "red",
      "brown",
      "magenta",
      "gray",
    ] as const) {
      const theme = matterBotChatTheme({ kind: "mascot", shape: 2, color });
      expect(theme.light.ink).toBe("#ffffff");
      expect(theme.dark.ink).toBe("#ffffff");
      expect(contrast(theme.light.bubble, theme.light.ink)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(theme.dark.bubble, theme.dark.ink)).toBeGreaterThanOrEqual(4.5);
    }

    for (const hex of ["#0d9488", "#00a592", "#14b8a6", "#06b6d4", "#0f766e", "#4f46e5"]) {
      const theme = matterBotChatTheme(hex);
      expect(theme.light.ink).toBe("#ffffff");
      expect(theme.dark.ink).toBe("#ffffff");
      expect(contrast(theme.light.bubble, theme.light.ink)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(theme.dark.bubble, theme.dark.ink)).toBeGreaterThanOrEqual(4.5);
    }

    const yellow = matterBotChatTheme({ kind: "mascot", shape: 2, color: "yellow" });
    expect(yellow.light.ink).toBe("#141416");
    expect(yellow.dark.ink).toBe("#141416");

    const customMint = matterBotChatTheme("#7bf1a8");
    expect(customMint.light.ink).toBe("#141416");
    expect(contrast(customMint.light.bubble, customMint.light.ink)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(customMint.dark.bubble, customMint.dark.ink)).toBeGreaterThanOrEqual(4.5);
  });

  it("handles custom hex colors (3-digit, 6-digit, and { ink } objects) with WCAG AA contrast", () => {
    for (const raw of ["#7c3aed", "#facc15", "#e11d48", "#06b6d4", "#111827", "#f0f"]) {
      const theme = matterBotChatTheme(raw);
      expect(contrast(theme.light.bubble, theme.light.ink)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(theme.dark.bubble, theme.dark.ink)).toBeGreaterThanOrEqual(4.5);
    }

    expect(matterBotChatTheme({ ink: "#7c3aed" })).toEqual(matterBotChatTheme("#7c3aed"));
  });

  it("produces all CSS custom properties for MatterBotChatView", () => {
    const vars = matterBotChatThemeCssVars({ kind: "mascot", shape: 0, color: "violet" });
    expect(vars["--mbc-accent"]).toBe("#804ee0");
    expect(vars["--mbc-accent-ink"]).toBe("#ffffff");
    expect(vars["--mbc-accent-dark"]).toMatch(/^#[0-9a-f]{6}$/u);
    expect(vars["--mbc-accent-dark-ink"]).toBe("#ffffff");
    expect(vars["--mbc-accent-hover"]).not.toBe(vars["--mbc-accent"]);
    expect(vars["--mbc-accent-dark-hover"]).not.toBe(vars["--mbc-accent-dark"]);
    expect(vars["--mbc-accent-tint"]).toMatch(/^rgba\(/u);
    expect(vars["--mbc-accent-dark-tint"]).toMatch(/^rgba\(/u);
  });
});
