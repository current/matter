import { describe, expect, it } from "vite-plus/test";

import {
  composerDockFrame,
  displayCornerRadius,
  homeComposerRise,
  homeComposerTabsLift,
} from "./homeLayout";

describe("composerDockFrame", () => {
  it("keeps the trailing edge fixed through a drag and reversal without scaling the glass", () => {
    for (const edge of [0, 110.5, 280, 162, 0]) {
      const frame = composerDockFrame(799 - edge, 0, 20);
      expect(frame).not.toHaveProperty("transform");
      expect(edge + frame.left + (frame.width ?? 0)).toBe(819);
    }
  });

  it("keeps the leading bar margin and releases the width outside a split", () => {
    expect(composerDockFrame(490, 20, 0)).toMatchObject({ left: -20, width: 510 });
    expect(composerDockFrame(undefined, 20, 0).width).toBeUndefined();
  });
});

describe("homeComposerTabsLift", () => {
  it("rests the card clear of the nav's top edge", () => {
    expect(homeComposerTabsLift(89, 25)).toBe(70);
    expect(homeComposerTabsLift(0, 25)).toBe(0);
  });
});

describe("homeComposerRise", () => {
  it("is nothing with the keyboard down", () => {
    expect(homeComposerRise(0, 0, 25, 64)).toBe(0);
  });

  it("rides the keyboard, less what the card and the nav already gave", () => {
    expect(homeComposerRise(336, 1, 25, 0)).toBe(336 + 8 - 25);
    expect(homeComposerRise(336, 1, 25, 64)).toBe(336 + 8 - 25 - 64);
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
