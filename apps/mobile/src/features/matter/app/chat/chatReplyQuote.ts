import { stripReplyMarkdownToPlainText } from "@t3tools/client-runtime/matter/message-reply";

/** One run of a quoted message: its words, or code kept as written. */
export interface ReplyQuoteBlock {
  readonly kind: "text" | "code";
  readonly text: string;
}

/** Enough to know the message by; the quote scrolls past what its bubble shows. */
const QUOTE_MAX_CHARS = 600;
const FENCE = /^\s*(```|~~~)/;

/** `text` cut to `max` characters at a word's end, or a line's in code, closed with an ellipsis. */
function cutQuote(text: string, max: number, code: boolean): string {
  const at = text.slice(0, max + 1).search(code ? /\n[^\n]*$/ : /\s\S*$/);
  const kept = text.slice(0, at > 0 ? at : max).trimEnd();
  return code ? `${kept}\n…` : `${kept.replace(/[,;:–—-]+$/u, "")}…`;
}

/**
 * A message's opening as the reply stage quotes it: paragraphs and list items on lines of their
 * own without their Markdown, and code with its line breaks and indents.
 */
export function replyQuoteBlocks(markdown: string): ReadonlyArray<ReplyQuoteBlock> {
  const blocks: Array<{ kind: "text" | "code"; lines: string[] }> = [];
  let fence: string | null = null;
  for (const line of markdown.split(/\r?\n/)) {
    const marker = FENCE.exec(line)?.[1] ?? null;
    if (marker !== null && (fence === null || fence === marker)) {
      fence = fence === null ? marker : null;
      if (fence !== null) blocks.push({ kind: "code", lines: [] });
      continue;
    }
    const kind = fence === null ? "text" : "code";
    const last = blocks.at(-1);
    if (kind === "code" || last?.kind === "text") last!.lines.push(line);
    else blocks.push({ kind, lines: [line] });
  }
  const quote: ReplyQuoteBlock[] = [];
  let room = QUOTE_MAX_CHARS;
  for (const block of blocks) {
    const code = block.kind === "code";
    const text = code
      ? block.lines.join("\n").replace(/^\n+|\s+$/g, "")
      : block.lines
          .map(stripReplyMarkdownToPlainText)
          .filter((line) => line.length > 0)
          .join("\n");
    if (text.length === 0) continue;
    if (text.length > room) {
      if (room > 40) quote.push({ kind: block.kind, text: cutQuote(text, room, code) });
      break;
    }
    quote.push({ kind: block.kind, text });
    room -= text.length;
  }
  return quote;
}
