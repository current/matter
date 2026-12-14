import { describe, expect, it } from "vite-plus/test";

import {
  MATTER_NAVIGATION_STORAGE_KEY,
  parseStoredMatterNavigation,
} from "./matterNavigationStore";

describe("parseStoredMatterNavigation", () => {
  it("reads the tab bar only when it was chosen", () => {
    expect(
      parseStoredMatterNavigation(JSON.stringify({ [MATTER_NAVIGATION_STORAGE_KEY]: "tabs" })),
    ).toEqual({ value: "tabs", zen: false, bot: false });
    expect(
      parseStoredMatterNavigation(JSON.stringify({ [MATTER_NAVIGATION_STORAGE_KEY]: "sidebar" })),
    ).toEqual({ value: "sidebar", zen: false, bot: false });
  });

  it("keeps the previous navigation while Zen is enabled and requires a real boolean", () => {
    const raw = (zen: unknown) => JSON.stringify({ [MATTER_NAVIGATION_STORAGE_KEY]: "tabs", zen });
    expect(parseStoredMatterNavigation(raw(true))).toEqual({
      value: "tabs",
      zen: true,
      bot: false,
    });
    expect(parseStoredMatterNavigation(raw("true"))).toEqual({
      value: "tabs",
      zen: false,
      bot: false,
    });
  });

  it("reads anything else as the sidebar", () => {
    expect(parseStoredMatterNavigation(null)).toEqual({ value: "sidebar", zen: false, bot: false });
    expect(parseStoredMatterNavigation("not json")).toEqual({
      value: "sidebar",
      zen: false,
      bot: false,
    });
    expect(parseStoredMatterNavigation("null")).toEqual({
      value: "sidebar",
      zen: false,
      bot: false,
    });
    expect(
      parseStoredMatterNavigation(JSON.stringify({ [MATTER_NAVIGATION_STORAGE_KEY]: "dock" })),
    ).toEqual({ value: "sidebar", zen: false, bot: false });
  });

  it("reads Bot Mode from a real boolean, and never beside Zen", () => {
    const raw = (extra: object) =>
      JSON.stringify({ [MATTER_NAVIGATION_STORAGE_KEY]: "tabs", ...extra });
    expect(parseStoredMatterNavigation(raw({ bot: true }))).toEqual({
      value: "tabs",
      zen: false,
      bot: true,
    });
    expect(parseStoredMatterNavigation(raw({ bot: "yes" })).bot).toBe(false);
    expect(parseStoredMatterNavigation(raw({ bot: true, zen: true }))).toEqual({
      value: "tabs",
      zen: true,
      bot: false,
    });
  });
});
