import { describe, expect, it } from "vite-plus/test";

import {
  bubbleMeasureRuns,
  decodeBotActivity,
  encodeBotActivity,
  glueLinkSeparators,
  huggedBubbleTextWidth,
  isMatterBotCardItem,
  isPlainBubbleText,
} from "./botChatRows";

describe("isMatterBotCardItem", () => {
  it("matches bot card tools by their bare name", () => {
    expect(isMatterBotCardItem({ type: "dynamic_tool", toolName: "matter_bot_card_form" })).toBe(
      true,
    );
    expect(
      isMatterBotCardItem({ type: "dynamic_tool", toolName: "mcp__t3-code__matter_bot_card" }),
    ).toBe(true);
    expect(isMatterBotCardItem({ type: "dynamic_tool", toolName: "matter_bot_memory_write" })).toBe(
      false,
    );
    expect(isMatterBotCardItem({ type: "command_execution" })).toBe(false);
  });
});

describe("bot activity", () => {
  it("round-trips a run's summary", () => {
    const activity = encodeBotActivity(["thinking", "reading", "browsing", "reading"]);
    expect(activity).toBe("reading:2,browsing:1");
    expect(decodeBotActivity(activity)).toEqual([
      { phase: "reading", count: 2 },
      { phase: "browsing", count: 1 },
    ]);
    expect(decodeBotActivity("")).toEqual([]);
  });
});

describe("huggedBubbleTextWidth", () => {
  const metrics = { fontSize: 17, maxWidth: 260 };
  it("hugs a short plain reply", () => {
    const width = huggedBubbleTextWidth("Done! Sent it.", metrics);
    expect(width).toBeGreaterThan(80);
    expect(width).toBeLessThan(160);
  });
  it("takes the full width for long or formatted replies", () => {
    expect(huggedBubbleTextWidth("word ".repeat(40), metrics)).toBeNull();
    expect(huggedBubbleTextWidth("- a list", metrics)).toBeNull();
    expect(huggedBubbleTextWidth("Two\nlines", metrics)).toBeNull();
    expect(huggedBubbleTextWidth("See [this](https://x.dev)", metrics)).toBeNull();
  });
  it("hugs plain replies that open with a number or name an issue", () => {
    expect(isPlainBubbleText("3 files changed.")).toBe(true);
    expect(isPlainBubbleText("Fixed in issue #42.")).toBe(true);
    expect(isPlainBubbleText("1. First")).toBe(false);
    expect(isPlainBubbleText("# Title")).toBe(false);
    expect(isPlainBubbleText("> quoted")).toBe(false);
  });
});

describe("bubbleMeasureRuns", () => {
  it("splits inline code out of plain prose", () => {
    expect(bubbleMeasureRuns("Changed most on local `main`, 226 files.")).toEqual([
      { text: "Changed most on local ", code: false, at: 0 },
      { text: "main", code: true, at: 22 },
      { text: ", 226 files.", code: false, at: 28 },
    ]);
    expect(bubbleMeasureRuns("Done!")).toEqual([{ text: "Done!", code: false, at: 0 }]);
    // A reply opening on code has no empty run sharing its offset (the runs are keyed by it).
    expect(bubbleMeasureRuns("`docs/` has 37.")).toEqual([
      { text: "docs/", code: true, at: 0 },
      { text: " has 37.", code: false, at: 7 },
    ]);
  });

  it("leaves formatted replies to the full width", () => {
    expect(bubbleMeasureRuns("- one\n- two")).toBeNull();
    expect(bubbleMeasureRuns("```\ncode\n```")).toBeNull();
    expect(bubbleMeasureRuns("**bold** reply")).toBeNull();
  });
});

describe("glueLinkSeparators", () => {
  it("keeps a separator on the link chip before it, never at a line's start", () => {
    expect(glueLinkSeparators("[a.md](file:///a.md) · [b.md](file:///b.md)")).toBe(
      "[a.md](file:///a.md)\u2060· [b.md](file:///b.md)",
    );
    expect(glueLinkSeparators("plain · words")).toBe("plain · words");
  });
});
