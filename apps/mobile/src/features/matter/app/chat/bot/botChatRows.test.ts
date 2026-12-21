import { describe, expect, it } from "vite-plus/test";

import {
  advanceBubbleFit,
  bubbleInkLines,
  bubbleMeasureRuns,
  bubbleFitProbes,
  type BubbleFitSearch,
  canFitBubble,
  decodeBotActivity,
  encodeBotActivity,
  glueLinkSeparators,
  isMatterBotCardItem,
  startBubbleFit,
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

describe("bubble fit", () => {
  // A reply whose longest line is 211pt: narrower, it wraps to a third line.
  const layout = (width: number) => ({ width, height: width >= 211 ? 44 : 66 });

  it("finds the longest line within half a point", () => {
    let search: BubbleFitSearch | number = startBubbleFit(300);
    let frames = 0;
    while (typeof search !== "number") {
      search = advanceBubbleFit(search, bubbleFitProbes(search).map(layout));
      frames += 1;
    }
    expect(search).toBeGreaterThanOrEqual(211);
    expect(search).toBeLessThanOrEqual(211.7);
    expect(frames).toBeLessThanOrEqual(6);
  });

  it("keeps code, tables and images at the full width", () => {
    expect(canFitBubble("Done, and the list:\n- one\n- two")).toBe(true);
    expect(canFitBubble("```\ncode\n```")).toBe(false);
    expect(canFitBubble("| a | b |\n| - | - |")).toBe(false);
    expect(canFitBubble("![shot](a.png)")).toBe(false);
    expect(canFitBubble("- [a.md](file:///a.md) · [b.md](file:///b.md)")).toBe(false);
  });
});

describe("bubble ink lines", () => {
  it("splits inline code out of plain prose", () => {
    expect(bubbleMeasureRuns("Changed most on local `main`, 226 files.")).toEqual([
      { text: "Changed most on local ", code: false },
      { text: "main", code: true },
      { text: ", 226 files.", code: false },
    ]);
    expect(bubbleMeasureRuns("- one\n- two")).toBeNull();
    expect(bubbleMeasureRuns("**bold** reply")).toBeNull();
  });

  it("drops the space each line broke at and keeps code runs whole", () => {
    const runs = bubbleMeasureRuns("Changed most on local `main`, 226 files.") ?? [];
    expect(bubbleInkLines(runs, ["Changed most on ", "local main, 226 files."])).toEqual([
      [{ text: "Changed most on", code: false }],
      [
        { text: "local ", code: false },
        { text: "main", code: true },
        { text: ", 226 files.", code: false },
      ],
    ]);
  });
});
