import { describe, expect, it } from "vite-plus/test";

import {
  MATTER_NAVIGATION_STORAGE_KEY,
  parseStoredMatterNavigation,
} from "./matterNavigationStore";

describe("parseStoredMatterNavigation", () => {
  it("reads the tab bar only when it was chosen", () => {
    expect(
      parseStoredMatterNavigation(JSON.stringify({ [MATTER_NAVIGATION_STORAGE_KEY]: "tabs" })),
    ).toEqual({ value: "tabs", zen: false });
    expect(
      parseStoredMatterNavigation(JSON.stringify({ [MATTER_NAVIGATION_STORAGE_KEY]: "sidebar" })),
    ).toEqual({ value: "sidebar", zen: false });
  });

  it("keeps the previous navigation while Zen is enabled and requires a real boolean", () => {
    const raw = (zen: unknown) => JSON.stringify({ [MATTER_NAVIGATION_STORAGE_KEY]: "tabs", zen });
    expect(parseStoredMatterNavigation(raw(true))).toEqual({ value: "tabs", zen: true });
    expect(parseStoredMatterNavigation(raw("true"))).toEqual({ value: "tabs", zen: false });
  });

  it("reads anything else as the sidebar", () => {
    expect(parseStoredMatterNavigation(null)).toEqual({ value: "sidebar", zen: false });
    expect(parseStoredMatterNavigation("not json")).toEqual({ value: "sidebar", zen: false });
    expect(parseStoredMatterNavigation("null")).toEqual({ value: "sidebar", zen: false });
    expect(
      parseStoredMatterNavigation(JSON.stringify({ [MATTER_NAVIGATION_STORAGE_KEY]: "dock" })),
    ).toEqual({ value: "sidebar", zen: false });
  });
});
