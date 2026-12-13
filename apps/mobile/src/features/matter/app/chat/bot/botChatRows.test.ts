import { describe, expect, it } from "vite-plus/test";

import {
  decodeBotActivity,
  encodeBotActivity,
  huggedBubbleTextWidth,
  isMatterBotCardItem,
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
});
