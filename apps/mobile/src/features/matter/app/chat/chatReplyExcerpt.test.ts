import { describe, expect, it } from "vite-plus/test";

import { chatPlainTextMarkdown } from "./chatReplyExcerpt";

describe("chatPlainTextMarkdown", () => {
  it("escapes markup, keeps indents and breaks every line where it was typed", () => {
    expect(chatPlainTextMarkdown("# not a heading\n  *still* text\n\n\n1. done")).toBe(
      "\\# not a heading\\\n\u00A0\u00A0\\*still\\* text\n\n1\\. done",
    );
  });
});
