import { describe, expect, it } from "vite-plus/test";

import { ENRICHED_LINK_PILL, enrichedTaskListStyle } from "./enrichedMarkdownStyle";

describe("ENRICHED_LINK_PILL", () => {
  it("adds no height beyond its font's line", () => {
    expect(ENRICHED_LINK_PILL.paddingVertical + ENRICHED_LINK_PILL.borderWidth).toBe(0);
  });
});

describe("enrichedTaskListStyle", () => {
  it("outlines the unchecked box in a lighter tone of the text, not the text itself", () => {
    const style = enrichedTaskListStyle({ color: "#1c1c1e", linkColor: "#0a66d8" });
    expect(style.borderColor).toBe("rgba(28, 28, 30, 0.45)");
    expect(style.checkedColor).toBe("#0a66d8");
    expect(style.checkedTextColor).toBe("#1c1c1e");
  });

  it("draws the checkmark in whichever of white or black reads on the accent", () => {
    expect(enrichedTaskListStyle({ color: "#1c1c1e", linkColor: "#0a66d8" }).checkmarkColor).toBe(
      "#FFFFFF",
    );
    expect(enrichedTaskListStyle({ color: "#f2f2f7", linkColor: "#9cc8ff" }).checkmarkColor).toBe(
      "#000000",
    );
  });
});
