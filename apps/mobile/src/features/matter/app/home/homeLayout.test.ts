import { describe, expect, it } from "vite-plus/test";

import { bottomNavMetrics } from "../navigation/bottomNavLayout";
import { displayCornerRadius, homeComposerLift, homeComposerRestBottom } from "./homeLayout";

const nav = bottomNavMetrics({ availableWidth: 402, bottomInset: 34, count: 3, fontScale: 1 });

describe("homeComposerRestBottom", () => {
  it("rests just above the nav, or above the home indicator without one", () => {
    expect(homeComposerRestBottom(nav, 34)).toBe(19 + 61 + 12);
    expect(homeComposerRestBottom(null, 34)).toBe(42);
    expect(homeComposerRestBottom(null, 0)).toBe(24);
  });
});

describe("homeComposerLift", () => {
  it("rises only as far as the keyboard reaches past its resting place", () => {
    const rest = homeComposerRestBottom(nav, 34);
    expect(homeComposerLift(0, rest)).toBe(0);
    expect(homeComposerLift(60, rest)).toBe(0);
    expect(homeComposerLift(336, rest)).toBe(336 + 8 - rest);
  });
});

describe("displayCornerRadius", () => {
  it("matches the hardware family from its safe area", () => {
    expect(displayCornerRadius(62, false)).toBe(62);
    expect(displayCornerRadius(59, false)).toBe(55);
    expect(displayCornerRadius(47, false)).toBe(47);
    expect(displayCornerRadius(20, false)).toBe(0);
    expect(displayCornerRadius(24, true)).toBe(18);
  });
});
