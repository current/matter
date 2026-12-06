import { describe, expect, it } from "vite-plus/test";

import { opticalTop, voiceLayout, voiceOrbSize } from "./voiceLayout";

const metrics = (region: { x: number; y: number; width: number; height: number }) =>
  ({
    reservedRegions: [{ kind: "division", ...region }],
  }) as never;

describe("voice layout", () => {
  it("reads tabletop from a crease across the display", () => {
    const window = { width: 669, height: 951 };
    expect(voiceLayout(metrics({ x: 0, y: 455, width: 669, height: 40 }), window, false)).toEqual({
      posture: "tabletop",
      fold: { axis: "horizontal", start: 455, end: 495 },
    });
  });

  it("reads a book from a crease down the display", () => {
    const window = { width: 951, height: 669 };
    const layout = voiceLayout(metrics({ x: 455, y: 0, width: 40, height: 669 }), window, false);
    expect(layout.posture).toBe("book");
  });

  it("splits the sideways inner display at its middle while UIKit reports no crease", () => {
    expect(voiceLayout(null, { width: 951, height: 669 }, false)).toEqual({
      posture: "book",
      fold: { axis: "vertical", start: 455.5, end: 495.5 },
    });
  });

  it("is the closed layout on a phone, the Duo closed, upright, and an iPad", () => {
    expect(voiceLayout(null, { width: 393, height: 852 }, false).posture).toBe("phone");
    expect(voiceLayout(null, { width: 466, height: 678 }, false).posture).toBe("phone");
    expect(voiceLayout(null, { width: 669, height: 951 }, false).posture).toBe("phone");
    expect(voiceLayout(null, { width: 1194, height: 834 }, true).posture).toBe("phone");
  });

  it("sizes the orb to its region within bounds", () => {
    expect(voiceOrbSize({ width: 466, height: 400 }, 0.6)).toBe(240);
    expect(voiceOrbSize({ width: 2000, height: 2000 }, 0.6)).toBe(320);
    expect(voiceOrbSize({ width: 100, height: 100 }, 0.6)).toBe(120);
  });

  it("sits a group a little above the column's centre", () => {
    expect(opticalTop(600, 400)).toBe(84);
    expect(opticalTop(300, 400)).toBe(0);
  });
});
