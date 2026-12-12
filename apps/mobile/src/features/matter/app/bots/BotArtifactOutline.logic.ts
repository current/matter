import type { RenderedTextChangeEvent } from "react-native-enriched-markdown";

import { type MarkdownNode, parseMarkdownDocument } from "../../../../lib/markdownDocument";

export const MIN_ARTIFACT_SECTIONS = 3;

function headingText(node: MarkdownNode): string {
  if (node.type === "text" || node.type === "inlineCode") return node.value;
  if ("children" in node) return node.children.map(headingText).join("");
  return "";
}

function label(text: string) {
  return text
    .replace(/[\u200e\u200f]/g, "")
    .trim()
    .replace(/\s+/g, " ");
}

export function artifactHeadings(markdown: string) {
  if (markdown.length < 800 && markdown.split("\n", 24).length < 24) return [];
  if (!/^ {0,3}(?:#{1,6}[ \t]|(?:=+|-+)[ \t]*$)/m.test(markdown)) return [];
  try {
    const headings = parseMarkdownDocument(markdown).children.flatMap((node) => {
      if (node.type !== "heading") return [];
      const title = label(headingText(node));
      return title ? [title] : [];
    });
    return headings.length >= MIN_ARTIFACT_SECTIONS ? headings : [];
  } catch {
    // A document too deeply nested for remark can still open in the native reader.
    return [];
  }
}

// Native offsets count displayed UTF-16 text. A paragraph can repeat a heading verbatim,
// so only pair occurrences when the counts agree and the order is unambiguous.
export function artifactHeadingRanges(
  headings: readonly string[],
  rendered: RenderedTextChangeEvent,
) {
  const counts = new Map<string, number>();
  for (const title of headings) counts.set(title, (counts.get(title) ?? 0) + 1);
  const matches = [];
  for (const block of rendered.blocks) {
    if (block.kind !== "text") continue;
    const text = rendered.text.slice(block.start, block.end);
    for (const match of text.matchAll(/[^\r\n]+/g)) {
      const title = label(match[0]);
      const remaining = counts.get(title);
      if (remaining === undefined) continue;
      const start = block.start + match.index;
      counts.set(title, remaining - 1);
      matches.push({ title, start, end: start + match[0].length });
    }
  }
  const expected = headings.filter((title) => counts.get(title) === 0);
  const sections = matches.filter(({ title }) => counts.get(title) === 0);
  if (
    sections.length < MIN_ARTIFACT_SECTIONS ||
    sections.some(({ title }, i) => title !== expected[i])
  ) {
    return [];
  }
  // The renderer checks every range against every block on each layout.
  return sections.slice(0, 100);
}
