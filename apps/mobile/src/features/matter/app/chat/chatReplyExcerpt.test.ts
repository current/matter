import { describe, expect, it } from "vite-plus/test";

import { chatPreviewText, chatReplyExcerpt } from "./chatReplyExcerpt";

describe("chatReplyExcerpt", () => {
  it("ends a heading and list items as sentences instead of running them together", () => {
    const text =
      "## Done\nI added `clamp` next to `sum` and the tests pass.\n\n- Reads the manifest first\n- Asks before it writes";
    expect(chatReplyExcerpt(text)).toBe(
      "Done. I added clamp next to sum and the tests pass. Reads the manifest first. Asks before it writes",
    );
  });

  it("keeps punctuation a line already has, inside emphasis too", () => {
    expect(chatReplyExcerpt("**Plan:**\nRead it first!")).toBe("Plan: Read it first!");
  });

  it("adds nothing to a one-line message", () => {
    expect(chatReplyExcerpt("Fix the bug")).toBe("Fix the bug");
  });

  it("leaves code blocks alone", () => {
    expect(chatReplyExcerpt("Run this\n```sh\nvp test\n```")).toBe("Run this. vp test");
  });
});

describe("chatPreviewText", () => {
  it("keeps a reply's lines, bullets, code and table rows readable without markup", () => {
    const text = [
      "## Done",
      "I added `clamp` next to **sum**.",
      "",
      "- Reads the manifest first",
      "",
      "```ts",
      "clamp(12, 0, 10); // 10",
      "```",
      "",
      "| Step | Tool |",
      "| --- | --- |",
      "| Read | `read` |",
    ].join("\n");
    expect(chatPreviewText(text)).toBe(
      [
        "Done",
        "I added clamp next to sum.",
        "",
        "• Reads the manifest first",
        "",
        "clamp(12, 0, 10); // 10",
        "",
        "Step · Tool",
        "Read · read",
      ].join("\n"),
    );
  });

  it("drops details tags but keeps their summary", () => {
    expect(chatPreviewText("<details><summary>Log</summary>\n\nline\n</details>")).toBe(
      "Log\n\nline",
    );
  });
});
