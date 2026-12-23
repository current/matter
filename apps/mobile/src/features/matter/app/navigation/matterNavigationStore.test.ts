import { describe, expect, it } from "vite-plus/test";

import {
  labsNavigation,
  isHomeNavigation,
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

  it("reads the Home navigation when it was chosen", () => {
    expect(
      parseStoredMatterNavigation(JSON.stringify({ [MATTER_NAVIGATION_STORAGE_KEY]: "home" })),
    ).toEqual({ value: "home", zen: false, bot: false });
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

describe("isHomeNavigation", () => {
  const home = { value: "home", zen: false, bot: false } as const;

  it("applies on an iPhone while chosen alone, or on the folded Duo cover screen under Sidebar", () => {
    expect(isHomeNavigation(home, false)).toBe(true);
    expect(isHomeNavigation({ ...home, value: "sidebar" }, false)).toBe(false);
    expect(isHomeNavigation({ ...home, value: "sidebar" }, false, true)).toBe(true);
    expect(isHomeNavigation({ ...home, value: "tabs" }, false, true)).toBe(false);
  });

  it("gives way to Zen and the Glass Bar, and never applies on an iPad", () => {
    expect(isHomeNavigation({ ...home, zen: true }, false)).toBe(false);
    expect(isHomeNavigation({ ...home, bot: true }, false)).toBe(false);
    expect(isHomeNavigation({ ...home, value: "sidebar", zen: true }, false, true)).toBe(false);
    expect(isHomeNavigation({ ...home, value: "sidebar", bot: true }, false, true)).toBe(false);
    expect(isHomeNavigation(home, true)).toBe(false);
    expect(isHomeNavigation({ ...home, value: "sidebar" }, true, true)).toBe(false);
  });
});

describe("labsNavigation", () => {
  it("names a stored Labs style, which outranks the sidebar or tab bar kept under it", () => {
    const tabs = { value: "tabs", zen: false, bot: false } as const;
    expect(labsNavigation(tabs)).toBeNull();
    expect(labsNavigation({ ...tabs, value: "home" })).toBe("home");
    expect(labsNavigation({ ...tabs, bot: true })).toBe("bar");
    expect(labsNavigation({ ...tabs, value: "home", zen: true })).toBe("zen");
  });
});
