import { extractReplyExcerpt } from "@t3tools/client-runtime/matter/message-reply";

const FENCE = /^\s*(?:```|~~~)/;
const TABLE_OR_RULE = /^\s*(?:\||[-*_]{3,}\s*$)/;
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
