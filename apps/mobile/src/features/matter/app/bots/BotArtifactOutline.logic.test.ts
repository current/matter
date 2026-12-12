import { expect, it } from "vite-plus/test";

import { artifactHeadingRanges, artifactHeadings } from "./BotArtifactOutline.logic";

it("locates repeated headings in native text across code and tables, including UTF-16 offsets", () => {
  const markdown = [
    "# 📚 **Guide**",
    "~~~md\n# Example\n~~~",
    "## Notes ###",
    "Paragraph. ".repeat(80),
    "````\n```\n## Notes\n````",
    "| Notes |\n| --- |",
    "[Notes](https://example.com)\n---",
  ].join("\n\n");
  const headings = artifactHeadings(markdown);
  expect(headings).toEqual(["📚 Guide", "Notes", "Notes"]);
  const text = "\n📚 Guide\nExample\nNotes\nSome prose\nNotes\nNotes";
  const code = text.indexOf("Example");
  const table = text.indexOf("Notes", text.indexOf("Some prose"));
  const sections = artifactHeadingRanges(headings, {
    text,
    blocks: [
      { kind: "text", start: 0, end: code - 1 },
      { kind: "code", start: code, end: code + 7 },
      { kind: "text", start: code + 8, end: table - 1 },
      { kind: "table", start: table, end: table + 5 },
      { kind: "text", start: table + 6, end: text.length },
    ],
  });
  expect(sections.map(({ start, end }) => text.slice(start, end))).toEqual(headings);
  expect(sections.map(({ start }) => start)).toEqual([
    1,
    text.indexOf("Notes"),
    text.lastIndexOf("Notes"),
  ]);
});

it("omits ambiguous prose matches and rejects out-of-order native targets", () => {
  const headings = ["Start", "Details", "Next", "End"];
  const locate = (text: string) =>
    artifactHeadingRanges(headings, {
      text,
      blocks: [{ kind: "text", start: 0, end: text.length }],
    });
  expect(locate("Start\nDetails\nNext\nDetails\nEnd").map(({ title }) => title)).toEqual([
    "Start",
    "Next",
    "End",
  ]);
  expect(locate("Next\nDetails\nStart\nEnd")).toEqual([]);
  expect(locate("Start\nNext")).toEqual([]);
});

it("keeps the picker out of short documents and long fenced examples", () => {
  expect(artifactHeadings("# One\n# Two\n# Three")).toEqual([]);
  expect(artifactHeadings("# One\n# Two\n~~~\n" + "# Three\n".repeat(100))).toEqual([]);
});
