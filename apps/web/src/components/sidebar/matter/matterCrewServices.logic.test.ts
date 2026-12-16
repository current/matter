import { describe, expect, it } from "vite-plus/test";

import {
  crewServiceHasActivity,
  isCrewIdleServiceShown,
  resolveCrewServiceDisplay,
  withCrewIdleServiceVisibility,
  type CrewServicePresence,
} from "./matterCrewServices.logic";

const IDLE: CrewServicePresence = {
  waiting: 0,
  running: 0,
  unread: 0,
  active: false,
  hasError: false,
};

describe("crewServiceHasActivity", () => {
  it("treats a service with no work, unread items, active route or error as idle", () => {
    expect(crewServiceHasActivity(IDLE)).toBe(false);
  });

  it("reveals activity for waiting, running, unread, active route or error", () => {
    expect(crewServiceHasActivity({ ...IDLE, waiting: 1 })).toBe(true);
    expect(crewServiceHasActivity({ ...IDLE, running: 1 })).toBe(true);
    expect(crewServiceHasActivity({ ...IDLE, unread: 2 })).toBe(true);
    expect(crewServiceHasActivity({ ...IDLE, active: true })).toBe(true);
    expect(crewServiceHasActivity({ ...IDLE, hasError: true })).toBe(true);
  });
});

describe("resolveCrewServiceDisplay", () => {
  it("hides disabled services", () => {
    expect(
      resolveCrewServiceDisplay({
        enabled: false,
        needsOnly: false,
        showWhenIdle: true,
        presence: { ...IDLE, waiting: 1 },
      }),
    ).toBe("hidden");
  });

  it("minimizes idle services by default and expands them when restored", () => {
    expect(
      resolveCrewServiceDisplay({
        enabled: true,
        needsOnly: false,
        showWhenIdle: false,
        presence: IDLE,
      }),
    ).toBe("minimized");
    expect(
      resolveCrewServiceDisplay({
        enabled: true,
        needsOnly: false,
        showWhenIdle: true,
        presence: IDLE,
      }),
    ).toBe("expanded");
  });

  it("always reveals activity, attention, unread completions, active routes and errors", () => {
    for (const presence of [
      { ...IDLE, waiting: 1 },
      { ...IDLE, running: 1 },
      { ...IDLE, unread: 1 },
      { ...IDLE, active: true },
      { ...IDLE, hasError: true },
    ]) {
      expect(
        resolveCrewServiceDisplay({
          enabled: true,
          needsOnly: false,
          showWhenIdle: false,
          presence,
        }),
      ).toBe("expanded");
    }
  });

  it("under the Needs you filter, shows only waiting attention and hides idle or running work", () => {
    expect(
      resolveCrewServiceDisplay({
        enabled: true,
        needsOnly: true,
        showWhenIdle: true,
        presence: { ...IDLE, running: 2, unread: 1 },
      }),
    ).toBe("hidden");
    expect(
      resolveCrewServiceDisplay({
        enabled: true,
        needsOnly: true,
        showWhenIdle: false,
        presence: { ...IDLE, waiting: 1 },
      }),
    ).toBe("expanded");
  });
});

describe("idle service preferences", () => {
  it("defaults to minimized and updates each service independently", () => {
    expect(isCrewIdleServiceShown({}, "cloud")).toBe(false);
    expect(isCrewIdleServiceShown({}, "aside")).toBe(false);

    const cloudShown = withCrewIdleServiceVisibility({}, "cloud", true);
    expect(isCrewIdleServiceShown(cloudShown, "cloud")).toBe(true);
    expect(isCrewIdleServiceShown(cloudShown, "aside")).toBe(false);
    expect(withCrewIdleServiceVisibility(cloudShown, "cloud", true)).toBe(cloudShown);

    const bothShown = withCrewIdleServiceVisibility(cloudShown, "aside", true);
    const onlyAside = withCrewIdleServiceVisibility(bothShown, "cloud", false);
    expect(isCrewIdleServiceShown(onlyAside, "cloud")).toBe(false);
    expect(isCrewIdleServiceShown(onlyAside, "aside")).toBe(true);
  });
});
