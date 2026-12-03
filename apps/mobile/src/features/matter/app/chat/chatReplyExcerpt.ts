import {
  extractReplyExcerpt,
  stripReplyMarkdownToPlainText,
} from "@t3tools/client-runtime/matter/message-reply";

const FENCE = /^\s*(?:```|~~~)/;
const TABLE_OR_RULE = /^\s*(?:\||[-*_]{3,}\s*$)/;
const TABLE_ROW = /^\s*\|(.+)\|\s*$/;
const TABLE_DIVIDER = /^[\s|:-]*-{3,}[\s|:-]*$/;
const BULLET = /^\s*[-*+]\s+/;
const DETAILS_TAG = /<\/?(?:details|summary)\b[^>]*>/g;
const ENDS_CLAUSE = /[.!?…:;,]["'”’)\]]*$/u;

/**
 * Ends each line that has text after it as a clause. The shared reply quote flattens a message by
 * joining its lines with a space, which runs a heading or list item into the next line
 * ("Done I added…"); closed lines read as sentences instead.
 */
export function closeReplyClauses(text: string): string {
  const lines = text.split(/\r?\n/);
  const lastText = lines.findLastIndex((line) => line.trim().length > 0 && !FENCE.test(line));
  let fenced = false;
  return lines
    .map((line, index) => {
      if (FENCE.test(line)) {
        fenced = !fenced;
        return line;
      }
      const trimmed = line.trimEnd();
      if (fenced || index >= lastText || trimmed.trim().length === 0) return line;
      if (TABLE_OR_RULE.test(trimmed)) return line;
      return ENDS_CLAUSE.test(trimmed.replace(/[*_`~]+$/, "")) ? trimmed : `${trimmed}.`;
    })
    .join("\n");
}

/** The quoted message as a short run of sentences. */
export function chatReplyExcerpt(text: string): string {
  return extractReplyExcerpt(closeReplyClauses(text));
}

/**
 * A long reply as plain lines for the clipped preview its menu lifts: markup drops, lines and
 * code keep their breaks, list items keep a bullet and table rows read across.
 */
export function chatPreviewText(markdown: string): string {
  let fenced = false;
  const lines: string[] = [];
  for (const line of markdown.split(/\r?\n/)) {
    if (FENCE.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) {
      lines.push(line.trimEnd());
      continue;
    }
    if (line.includes("|") && TABLE_DIVIDER.test(line)) continue;
    const row = TABLE_ROW.exec(line);
    const text = row
      ? row[1]!
          .split("|")
          .map((cell) => stripReplyMarkdownToPlainText(cell))
          .filter((cell) => cell.length > 0)
          .join(" · ")
      : stripReplyMarkdownToPlainText(line.replace(DETAILS_TAG, ""));
    lines.push(!row && BULLET.test(line) ? `• ${text}` : text);
  }
  return lines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
