import { describe, expect, it } from "vite-plus/test";

import {
  MATTER_NAVIGATION_STORAGE_KEY,
  parseStoredMatterNavigation,
} from "./matterNavigationStore";

describe("parseStoredMatterNavigation", () => {
  it("reads the tab bar only when it was chosen", () => {
    expect(
      parseStoredMatterNavigation(JSON.stringify({ [MATTER_NAVIGATION_STORAGE_KEY]: "tabs" })),
    ).toBe("tabs");
    expect(
      parseStoredMatterNavigation(JSON.stringify({ [MATTER_NAVIGATION_STORAGE_KEY]: "sidebar" })),
    ).toBe("sidebar");
  });

  it("reads anything else as the sidebar", () => {
    expect(parseStoredMatterNavigation(null)).toBe("sidebar");
    expect(parseStoredMatterNavigation("not json")).toBe("sidebar");
    expect(parseStoredMatterNavigation("null")).toBe("sidebar");
    expect(
      parseStoredMatterNavigation(JSON.stringify({ [MATTER_NAVIGATION_STORAGE_KEY]: "dock" })),
    ).toBe("sidebar");
  });
});
