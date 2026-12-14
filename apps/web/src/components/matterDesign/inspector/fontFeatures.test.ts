// oxlint-disable effecttsgo/node-builtin-import -- reads font files the web app already depends on.
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import { describe, expect, it } from "vite-plus/test";

import {
  blobSource,
  bytesSource,
  mergeFontFileInfo,
  readFontFileInfo,
} from "@t3tools/shared/matterDesign/fontFileInfo";
import {
  availableFeatures,
  featureOn,
  formatFeatureSettings,
  formatVariationSettings,
  parseFeatureSettings,
  parseVariationSettings,
  withFeature,
} from "./fontFeatures";

const resolve = NodeModule.createRequire(import.meta.url).resolve;
const fontBytes = (specifier: string) => new Uint8Array(NodeFS.readFileSync(resolve(specifier)));

describe("readFontFileInfo", () => {
  it("reads a WOFF2 file's features and variable axes through Brotli", async () => {
    const info = await readFontFileInfo(
      bytesSource(
        fontBytes(
          "@fontsource-variable/google-sans-flex/files/google-sans-flex-latin-full-normal.woff2",
        ),
      ),
    );
    expect(info).not.toBeNull();
    expect([...info!.features]).toEqual(
      expect.arrayContaining(["liga", "tnum", "lnum", "frac", "zero", "ss01", "ss02", "kern"]),
    );
    expect(info!.features.has("smcp")).toBe(false);
    expect(info!.axes).toEqual([
      { tag: "opsz", name: "Optical Size", min: 6, default: 18, max: 144 },
      { tag: "wdth", name: "Width", min: 25, default: 100, max: 151 },
      { tag: "wght", name: "Weight", min: 1, default: 400, max: 1000 },
      { tag: "GRAD", name: "Grade", min: 0, default: 0, max: 100 },
      { tag: "ROND", name: "Roundness", min: 0, default: 0, max: 100 },
      { tag: "slnt", name: "Slant", min: -10, default: 0, max: 0 },
    ]);
  });

  it("reads WOFF tables through zlib and a static font's empty axis list", async () => {
    const info = await readFontFileInfo(
      bytesSource(fontBytes("@fontsource/commit-mono/files/commit-mono-latin-400-normal.woff")),
    );
    expect(info!.axes).toEqual([]);
    expect(availableFeatures(info!.features)).toEqual({
      named: [],
      sets: ["ss01", "ss02", "ss03", "ss04", "ss05"],
      variants: [
        "cv01",
        "cv02",
        "cv03",
        "cv04",
        "cv05",
        "cv06",
        "cv07",
        "cv08",
        "cv09",
        "cv10",
        "cv11",
      ],
    });
  });

  it("reads TrueType tables by slice, and refuses what is not a font", async () => {
    const bytes = fontBytes("katex/dist/fonts/KaTeX_Main-Regular.ttf");
    const info = await readFontFileInfo(blobSource(new Blob([bytes])));
    expect(info).toEqual({ features: new Set(), axes: [] });
    expect(await readFontFileInfo(bytesSource(new TextEncoder().encode("<!doctype html>")))).toBe(
      null,
    );
    expect(await readFontFileInfo(bytesSource(bytes.subarray(0, 40)))).toBe(null);
  });

  it("merges faces of one family", () => {
    const axis = { tag: "wdth", name: "Width", min: 75, default: 100, max: 100 };
    expect(
      mergeFontFileInfo([
        { features: new Set(["liga"]), axes: [axis] },
        { features: new Set(["tnum"]), axes: [{ ...axis, min: 50, max: 125 }] },
      ]),
    ).toEqual({ features: new Set(["liga", "tnum"]), axes: [{ ...axis, min: 50, max: 125 }] });
  });
});

describe("feature settings", () => {
  it("falls back to the common features when the font can't be read", () => {
    expect(availableFeatures(null)).toEqual({
      named: [
        "kern",
        "liga",
        "dlig",
        "tnum",
        "onum",
        "lnum",
        "smcp",
        "c2sc",
        "frac",
        "zero",
        "case",
      ],
      sets: ["ss01"],
      variants: [],
    });
  });

  it("parses computed values and writes only what differs from the defaults", () => {
    const settings = parseFeatureSettings(`"liga" 0, "tnum", 'ss02' on, "zero" off, bogus`);
    expect([...settings]).toEqual([
      ["liga", 0],
      ["tnum", 1],
      ["ss02", 1],
      ["zero", 0],
    ]);
    expect(featureOn(settings, "liga")).toBe(false);
    expect(featureOn(settings, "kern")).toBe(true);
    expect(featureOn(settings, "smcp")).toBe(false);
    expect(parseFeatureSettings("normal").size).toBe(0);

    expect(formatFeatureSettings(withFeature(new Map(), "kern", false))).toBe(`"kern" 0`);
    expect(formatFeatureSettings(withFeature(new Map(), "kern", true))).toBe(null);
    expect(formatFeatureSettings(withFeature(settings, "liga", true))).toBe(
      `"tnum", "ss02", "zero" 0`,
    );
    expect(formatFeatureSettings(withFeature(new Map([["calt", 0]]), "tnum", true))).toBe(
      `"calt" 0, "tnum"`,
    );
  });

  it("parses and writes variation settings", () => {
    const settings = parseVariationSettings(`"wdth" 75, "opsz" 12.5, "GRAD" -50`);
    expect([...settings]).toEqual([
      ["wdth", 75],
      ["opsz", 12.5],
      ["GRAD", -50],
    ]);
    expect(parseVariationSettings("normal").size).toBe(0);
    expect(formatVariationSettings(new Map([["slnt", -7.12345]]))).toBe(`"slnt" -7.123`);
    expect(formatVariationSettings(new Map())).toBe(null);
  });
});
