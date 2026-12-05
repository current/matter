import { getResolvedOrResolveTheme } from "@pierre/diffs";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  MATTER_READABLE_DARK_THEME_NAME,
  matterDiffThemeName,
  readableDarkSyntaxColor,
  readableOnDarkCode,
} from "./matterDiffContrast.matter";

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((start) => {
    const value = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(foreground: string, background: string): number {
  return (luminance(foreground) + 0.05) / (luminance(background) + 0.05);
}

// pierre-dark's faintest syntax colors: punctuation, comment, function, type, property, keyword.
const PIERRE_DARK_FAINT = ["#636363", "#737373", "#9d6afb", "#d568ea", "#009fff", "#ff678d"];
// Dark code surfaces under Native Mac: the card, added and deleted lines, and changed words on each.
const DARK_CODE_SURFACES = ["#111111", "#131c18", "#201615", "#103d2d", "#4c1a1d"];

function hue(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16));
  return Math.atan2(Math.sqrt(3) * (g! - b!), 2 * r! - g! - b!);
}

describe("readableOnDarkCode", () => {
  it("brings pierre-dark's faint colors to 4.5:1 on every dark code surface", () => {
    for (const color of PIERRE_DARK_FAINT) {
      for (const surface of DARK_CODE_SURFACES) {
        expect(contrast(readableDarkSyntaxColor(color), surface)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("only lightens, keeping each color's hue", () => {
    for (const color of ["#9d6afb", "#d568ea", "#009fff", "#ff678d"]) {
      const lifted = readableOnDarkCode(color);
      expect(luminance(lifted)).toBeGreaterThan(luminance(color));
      expect(hue(lifted)).toBeCloseTo(hue(color), 1);
    }
  });

  it("keeps pierre-dark's greys apart, punctuation under comments under parameters", () => {
    const [punctuation, comment, parameter] = ["#636363", "#737373", "#a3a3a3"].map((color) =>
      luminance(readableDarkSyntaxColor(color)),
    ) as [number, number, number];
    expect(comment).toBeGreaterThan(punctuation + 0.02);
    expect(parameter).toBeGreaterThan(comment + 0.02);
  });

  it("leaves colors that already read unchanged", () => {
    expect(readableOnDarkCode("#5ecc71")).toBe("#5ecc71");
    expect(readableOnDarkCode("#fafafa")).toBe("#fafafa");
  });

  it("keeps an alpha suffix and ignores non-hex values", () => {
    expect(readableOnDarkCode("#63636380")).toMatch(/80$/);
    expect(readableOnDarkCode("var(--x)")).toBe("var(--x)");
  });
});

describe("matter-dark", () => {
  it("resolves as pierre-dark with its faint syntax lifted", async () => {
    const theme = await getResolvedOrResolveTheme(MATTER_READABLE_DARK_THEME_NAME, "highlights");
    expect(theme.zed?.style.syntax?.["punctuation"]).toEqual({
      color: readableDarkSyntaxColor("#636363"),
    });
    expect(theme.zed?.style.syntax?.["string"]).toEqual({ color: "#5ecc71" });
  });
});

describe("matterDiffThemeName", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("swaps pierre-dark for the readable theme only under Native Mac", () => {
    expect(matterDiffThemeName("pierre-dark")).toBe("pierre-dark");
    vi.stubGlobal("document", { documentElement: { dataset: { matterNative: "" } } });
    expect(matterDiffThemeName("pierre-dark")).toBe(MATTER_READABLE_DARK_THEME_NAME);
    expect(matterDiffThemeName("t3-light")).toBe("t3-light");
  });
});
