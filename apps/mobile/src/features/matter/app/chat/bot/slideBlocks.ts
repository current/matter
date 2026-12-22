import type { RootContent } from "mdast";
import remarkParse from "remark-parse";
import { unified } from "unified";

import { hasMarkdownTable } from "../chatMarkdown";

export interface SlideBlock {
  readonly markdown: string;
  /** Room over the block, past what its own first line keeps clear. */
  readonly gap: number;
}

type Kind = "text" | "heading" | "item" | "box" | "other";

const parser = unified().use(remarkParse);
// References, footnotes, HTML and display math reach across blocks.
const CROSSES_BLOCKS = /^ {0,3}\[[^\]\n]+\]:|\[\^|<\/?[a-z!]|\$\$|\\\[/im;

/** The gaps the markdown view draws between blocks of one document (`EnrichedMarkdownText`). */
function gapBetween(before: Kind, after: Kind): number {
  if (before === "item" && after === "item") return 8;
  // A box opens a new run of text, whose heading keeps its own margin on top of the box's.
  if (before === "box") return 12;
  const bottom = before === "item" ? 9 : 8;
  return after === "heading" ? bottom - 8 : bottom;
}

/**
 * A reply's blocks, whole list items included, each to draw as its own view so its height can
 * follow the sidebar. Null for one block, or for markdown that only reads right as a whole.
 */
export function slideBlocks(markdown: string): ReadonlyArray<SlideBlock> | null {
  if (CROSSES_BLOCKS.test(markdown)) return null;
  const blocks: Array<{ start: number; end: number; first: Kind; last: Kind; gap: number }> = [];
  const add = (kind: Kind, node: RootContent | { position?: RootContent["position"] }) => {
    const start = node.position?.start;
    const end = node.position?.end.offset;
    // A marker set in from the margin would lose the indent its continuation lines keep.
    if (start?.offset === undefined || end === undefined || start.column !== 1) return false;
    const last = blocks.at(-1);
    if (last && (kind === "other" || last.last === "other")) {
      last.end = end;
      last.last = kind;
    } else {
      const gap = last ? gapBetween(last.last, kind) : 0;
      blocks.push({ start: start.offset, end, first: kind, last: kind, gap });
    }
    return true;
  };
  for (const node of parser.parse(markdown).children) {
    if (node.type === "list") {
      // The view sizes a list's gutter for its largest number.
      if ((node.start ?? 1) + node.children.length > 100 || node.spread) return null;
      if (!node.children.every((item) => !item.spread && add("item", item))) return null;
      continue;
    }
    const kind =
      node.type === "heading"
        ? "heading"
        : node.type === "code"
          ? "box"
          : node.type !== "paragraph" || node.children.some((child) => child.type === "image")
            ? "other"
            : hasMarkdownTable(
                  markdown.slice(node.position?.start.offset, node.position?.end.offset),
                )
              ? "box"
              : "text";
    if (!add(kind, node)) return null;
  }
  if (blocks.length < 2) return null;
  return blocks.map(({ start, end, gap }) => ({ markdown: markdown.slice(start, end), gap }));
}
