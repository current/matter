import { describe, expect, it } from "vite-plus/test";

import { displayCornerRadius, homeComposerLift, homeComposerRestBottom } from "./homeLayout";

describe("homeComposerRestBottom", () => {
  it("rests in the safe area clear of the home indicator, as Sleeve's does", () => {
    expect(homeComposerRestBottom(34)).toBe(26);
    expect(homeComposerRestBottom(0)).toBe(16);
  });
});

describe("homeComposerLift", () => {
  it("rises only as far as the keyboard reaches past its resting place", () => {
    const rest = homeComposerRestBottom(34);
    expect(homeComposerLift(0, rest)).toBe(0);
    expect(homeComposerLift(10, rest)).toBe(0);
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
