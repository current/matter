import { describe, expect, it } from "vite-plus/test";

import {
  decodeBotActivity,
  encodeBotActivity,
  glueLinkSeparators,
  isMatterBotCardItem,
} from "./botChatRows";

describe("isMatterBotCardItem", () => {
  const ref = { cardId: "mbc_abcdefghijkl", kind: "choice", revision: 1 };
  it("matches finished card tools by the card their output names", () => {
    const tool = (status: string, output: unknown, toolName = "mcp__t3-code__matter_bot_ask") => ({
      type: "dynamic_tool",
      toolName,
      status,
      output,
    });
    expect(isMatterBotCardItem(tool("completed", { matterCard: ref }))).toBe(true);
    expect(
      isMatterBotCardItem(
        tool("completed", { matterCard: ref }, "Run mcp_t3-code_matter_bot_show"),
      ),
    ).toBe(true);
    expect(
      isMatterBotCardItem(
        tool("completed", { matterCard: ref }, "Run mcp_t3-code_matter_bot_show completed"),
      ),
    ).toBe(true);
    expect(isMatterBotCardItem(tool("running", { matterCard: ref }))).toBe(false);
    expect(isMatterBotCardItem(tool("completed", { ok: true }))).toBe(false);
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

describe("glueLinkSeparators", () => {
  it("keeps a separator on the link chip before it, never at a line's start", () => {
    expect(glueLinkSeparators("[a.md](file:///a.md) · [b.md](file:///b.md)")).toBe(
      "[a.md](file:///a.md)\u2060· [b.md](file:///b.md)",
    );
    expect(glueLinkSeparators("plain · words")).toBe("plain · words");
  });
});
