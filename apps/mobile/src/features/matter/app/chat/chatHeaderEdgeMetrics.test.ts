import { describe, expect, it } from "vite-plus/test";

import {
  chatHeaderEdgeFallbackGradient,
  chatTopClearance,
  resolveChatHeaderEdgeHeight,
  TOP_EDGE_BLUR_TAIL,
} from "./chatHeaderEdgeMetrics";

describe("chatHeaderEdgeMetrics", () => {
  it("clears floating rail and bot titles even when the vertical bar reports no top inset", () => {
    expect(chatTopClearance(0, { kind: "rail", height: 44 })).toBe(58);
    expect(chatTopClearance(14, { kind: "bot", top: 24, height: null })).toBe(78);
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

  it("extends past the bar bottom by the progressive feathering tail across postures", () => {
    // Duo landscape RailChatTitle (14pt top + 44pt pill = 58pt) -> 94pt total
    expect(resolveChatHeaderEdgeHeight(58)).toBe(58 + TOP_EDGE_BLUR_TAIL);
    // Grok Bot Duo landscape bar (25pt top + 44pt pill = 69pt) -> 105pt total
    expect(resolveChatHeaderEdgeHeight(69)).toBe(105);
    // Standard Dynamic Island iPhone (59pt safe area + 44pt nav bar = 103pt) -> 139pt total
    expect(resolveChatHeaderEdgeHeight(103)).toBe(139);
  });

  it("produces a smooth monotonic fallback gradient with plateau above 80pt", () => {
    const duo = chatHeaderEdgeFallbackGradient("244, 244, 244", 94);
    expect(duo).toContain("rgba(244, 244, 244, 0.96) 0%");
    expect(duo).toContain("rgba(244, 244, 244, 0.92) 14.9%");
    expect(duo).toContain("rgba(244, 244, 244, 0) 100%");

    const compact = chatHeaderEdgeFallbackGradient("0, 0, 0", 72);
    expect(compact).toContain("rgba(0, 0, 0, 0.96) 0%");
    expect(compact).not.toContain("0.92");
    expect(compact).toContain("rgba(0, 0, 0, 0) 100%");
  });
});
