import { describe, expect, it } from "vite-plus/test";

import {
  chatPlainTextMarkdown,
  chatPreviewRuns,
  chatPreviewSource,
  chatReplyExcerpt,
} from "./chatReplyExcerpt";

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
      "3) Leaves this marker as written",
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
      { kind: "text", text: "I added " },
      { kind: "inlineCode", text: "clamp" },
      {
        kind: "text",
        text: " next to sum.\n\n• Reads the manifest first\n2. Asks before it writes\n3) Leaves this marker as written\n\n",
      },
      { kind: "code", text: "clamp(12, 0, 10); // 10\n\n" },
      { kind: "quote", text: "Tests pass.\n\n" },
      { kind: "text", text: "Step · Tool\nRead · read" },
    ]);
  });

  it("keeps a list item's marker before its inline code", () => {
    expect(chatPreviewRuns("- `parser.ts` - reads the file")).toEqual([
      { kind: "text", text: "• " },
      { kind: "inlineCode", text: "parser.ts" },
      { kind: "text", text: " - reads the file" },
    ]);
  });

  it("drops details tags but keeps their summary, and collapses runs of blank lines", () => {
    expect(chatPreviewRuns("<details><summary>Log</summary>\n\n\n\nline\n</details>\n")).toEqual([
      { kind: "text", text: "Log\n\nline" },
    ]);
  });

  it("reads double-backtick code whole", () => {
    expect(chatPreviewRuns("Run ``a `b` c`` now")).toEqual([
      { kind: "text", text: "Run " },
      { kind: "inlineCode", text: "a `b` c" },
      { kind: "text", text: " now" },
    ]);
  });

  it("builds no more of a long reply than a preview can show", () => {
    const runs = chatPreviewRuns(
      Array.from({ length: 400 }, (_, index) => `Line ${index}`).join("\n"),
    );
    expect(runs.map((run) => run.text).join("").length).toBe(2000);
  });

  it("pairs a backtick run only with one of the same length", () => {
    expect(chatPreviewRuns("a ` b ``c`` d")).toEqual([
      { kind: "text", text: "a ` b " },
      { kind: "inlineCode", text: "c" },
      { kind: "text", text: " d" },
    ]);
  });
});

describe("chatPreviewSource", () => {
  it("ends a streaming reply's preview at its last finished line or sentence", () => {
    expect(chatPreviewSource("First line\nSecond is half wri", true)).toBe("First line\n");
    expect(chatPreviewSource("One sentence. Another is half", true)).toBe("One sentence.");
    expect(chatPreviewSource("No sentence has ended yet", true)).toBe("No sentence has ended yet");
  });

  it("stops changing once a streaming reply is past what a preview shows", () => {
    const long = `${"word ".repeat(500)}`;
    expect(chatPreviewSource(`${long}more.`, true)).toBe(
      chatPreviewSource(`${long}more. And more`, true),
    );
  });

  it("reads a finished reply up to the line that crosses the cap", () => {
    const text = `${"a".repeat(2100)}\nnext`;
    expect(chatPreviewSource(text, false)).toBe("a".repeat(2100));
    expect(chatPreviewSource("short", false)).toBe("short");
  });
});

describe("chatPlainTextMarkdown", () => {
  it("escapes markup, keeps indents and breaks every line where it was typed", () => {
    expect(chatPlainTextMarkdown("# not a heading\n  *still* text\n\n\n1. done")).toBe(
      "\\# not a heading\\\n\u00A0\u00A0\\*still\\* text\n\n1\\. done",
    );
  });
});
