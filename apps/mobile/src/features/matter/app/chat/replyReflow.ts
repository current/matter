/** Matter's chat text at its default size, in points; only their ratios matter. */
const LINE = 22;
const CHARACTER = 6.6;
const INDENT = 22;
const PARAGRAPH_GAP = 8;
const CODE_LINE = 18.6;
const CODE_HEADER = 46;
const CODE_FOOT = 20;
const TABLE_ROW = 36;

/** How tall each line of a reply's markdown draws in a column `width` wide. */
function lineHeights(markdown: string, width: number, scale: number): number[] {
  let fenced = false;
  return markdown.split("\n").map((line) => {
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced;
      return fenced ? CODE_HEADER : CODE_FOOT;
    }
    if (fenced) return CODE_LINE;
    if (line.trim() === "" || /^\s*\|[\s:|-]+\|?\s*$/.test(line)) return 0;
    if (/^\s*\|/.test(line)) return TABLE_ROW;
    const marker = /^\s*([-*+>]|\d+[.)])\s+/.exec(line)?.[0].length ?? 0;
    const room = Math.max(CHARACTER, width / scale - (marker > 0 ? INDENT : 0));
    return Math.ceil(((line.length - marker) * CHARACTER) / room) * LINE + PARAGRAPH_GAP;
  });
}

/**
 * Where the line `share` of the way down a reply stands once its column goes from `from` to `to`
 * wide. Prose rewraps and code doesn't, so the same share would show other lines.
 */
export function reflowShare(
  markdown: string,
  share: number,
  from: number,
  to: number,
  scale: number,
): number {
  if (Math.abs(from - to) < 1) return share;
  const before = lineHeights(markdown, from, scale);
  const after = lineHeights(markdown, to, scale);
  const sum = (heights: number[]) => heights.reduce((total, height) => total + height, 0);
  let left = share * sum(before);
  let above = 0;
  for (const [index, height] of before.entries()) {
    if (left < height) {
      above += (left / height) * after[index]!;
      break;
    }
    left -= height;
    above += after[index]!;
  }
  const total = sum(after);
  return total > 0 ? Math.min(1, above / total) : share;
}
