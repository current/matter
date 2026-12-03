import { describe, expect, it } from "vite-plus/test";

import { chatPlainTextMarkdown, chatPreviewRuns, chatReplyExcerpt } from "./chatReplyExcerpt";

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

describe("chatPreviewRuns", () => {
  it("keeps a reply's headings, code and quotes apart and its lines readable without markup", () => {
    const text = [
      "## Done",
      "I added `clamp` next to **sum**.",
      "",
      "- Reads the manifest first",
      "2. Asks before it writes",
      "",
      "```ts",
      "clamp(12, 0, 10); // 10",
      "```",
      "",
      "> Tests pass.",
      "",
      "| Step | Tool |",
      "| --- | --- |",
      "| Read | `read` |",
    ].join("\n");
    expect(chatPreviewRuns(text)).toEqual([
      { kind: "heading", text: "Done\n" },
      {
        kind: "text",
        text: "I added clamp next to sum.\n\n• Reads the manifest first\n2. Asks before it writes\n\n",
      },
      { kind: "code", text: "clamp(12, 0, 10); // 10\n\n" },
      { kind: "quote", text: "Tests pass.\n\n" },
      { kind: "text", text: "Step · Tool\nRead · read" },
    ]);
  });

  it("drops details tags but keeps their summary, and collapses runs of blank lines", () => {
    expect(chatPreviewRuns("<details><summary>Log</summary>\n\n\n\nline\n</details>\n")).toEqual([
      { kind: "text", text: "Log\n\nline" },
    ]);
  });
});

describe("chatPlainTextMarkdown", () => {
  it("escapes markup, keeps indents and breaks every line where it was typed", () => {
    expect(chatPlainTextMarkdown("# not a heading\n  *still* text\n\n\n1. done")).toBe(
      "\\# not a heading\\\n\u00A0\u00A0\\*still\\* text\n\n1\\. done",
    );
  });
});
