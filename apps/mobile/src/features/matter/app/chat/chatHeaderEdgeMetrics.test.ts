import { describe, expect, it } from "vite-plus/test";

import {
  chatHeaderEdgeFallbackGradient,
  chatTopClearance,
  resolveChatHeaderEdgeHeight,
} from "./chatHeaderEdgeMetrics";

describe("chatHeaderEdgeMetrics", () => {
  it("clears floating rail and bot titles even when the vertical bar reports no top inset", () => {
    expect(chatTopClearance(0, { kind: "rail", height: 44 })).toBe(58);
    expect(chatTopClearance(14, { kind: "bot", top: 24, height: null })).toBe(68);
    expect(chatTopClearance(68, { kind: "bot", top: 24, height: 70 })).toBe(94);
    expect(chatTopClearance(68, { kind: "rail", height: 52 })).toBe(76);
  });

  it("keeps the full portrait navigation inset when it covers the title", () => {
    expect(chatTopClearance(103, null)).toBe(103);
    expect(chatTopClearance(103, { kind: "bot", top: 24, height: 54 })).toBe(103);
  });

  it("hides the edge when bar height is zero or negative", () => {
    expect(resolveChatHeaderEdgeHeight(0)).toBe(0);
    expect(resolveChatHeaderEdgeHeight(-12)).toBe(0);
    expect(resolveChatHeaderEdgeHeight(Number.NaN)).toBe(0);
  });

  it("ends 20pt below the title without counting the top inset twice", () => {
    const rail = chatTopClearance(0, { kind: "rail", height: 44 });
    expect(resolveChatHeaderEdgeHeight(rail)).toBe(78);
    expect(resolveChatHeaderEdgeHeight(24 + 44)).toBe(88);
    expect(resolveChatHeaderEdgeHeight(103)).toBe(123);
  });

  it("fades from the top through the pill with no opaque plateau on either ground", () => {
    const light = "244, 244, 244";
    expect(chatHeaderEdgeFallbackGradient(light, "light")).toBe(
      `linear-gradient(to bottom, rgba(${light}, 0.76) 0%, rgba(${light}, 0.55) 25%, ` +
        `rgba(${light}, 0.27) 52%, rgba(${light}, 0.08) 78%, rgba(${light}, 0) 100%)`,
    );
    const dark = "0, 0, 0";
    expect(chatHeaderEdgeFallbackGradient(dark, "dark")).toBe(
      `linear-gradient(to bottom, rgba(${dark}, 0.92) 0%, rgba(${dark}, 0.68) 25%, ` +
        `rgba(${dark}, 0.34) 52%, rgba(${dark}, 0.1) 78%, rgba(${dark}, 0) 100%)`,
    );
  });
});
