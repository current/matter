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

export interface ChatPreviewRun {
  readonly kind: "text" | "heading" | "code" | "inlineCode" | "quote";
  /** The run's text, ending in the break before the next line when the next line is another run. */
  readonly text: string;
}

const HEADING = /^\s{0,3}#{1,6}\s+/;
const QUOTE = /^\s*>/;
const ORDERED = /^\s*(\d+)\.\s+/;
const INLINE_CODE = /(?<!`)(`+)(?!`)([^\n]+?)(?<!`)\1(?!`)/g;
/** Private-use marks that hold an inline code span's place while the line's markup is stripped. */
const CODE_MARK = /\uE000(\d+)\uE001/;
/** More than a preview can show at any width, so a long reply builds only what lifts. */
export const PREVIEW_SOURCE_CHARS = 2000;
/** Where a streaming reply's preview may end: a line break or a finished sentence. */
const STREAM_BREAK = /\n|[.!?](?=\s)|[。！？]/g;

type PreviewSpan = { readonly kind: ChatPreviewRun["kind"]; readonly text: string };

/** A line's text without markup, its inline code kept as spans of its own. */
function lineSpans(line: string, kind: ChatPreviewRun["kind"]): PreviewSpan[] {
  const codes: string[] = [];
  const marked = line.replace(
    INLINE_CODE,
    (_, _ticks: string, code: string) => `\uE000${codes.push(code.trim()) - 1}\uE001`,
  );
  const parts = stripReplyMarkdownToPlainText(marked).split(CODE_MARK);
  const spans: PreviewSpan[] = [];
  parts.forEach((part, index) => {
    const text = index % 2 === 1 ? (codes[Number(part)] ?? "") : part;
    if (text.length > 0) spans.push({ kind: index % 2 === 1 ? "inlineCode" : kind, text });
  });
  return spans;
}

/**
 * A reply as styled runs for the clipped preview its menu lifts: markup drops, headings, code
 * blocks, inline code and quotes keep their look, lines keep their breaks, list items keep their
 * marker and table rows read across. Runs of one kind merge, so the preview stays one short `Text`.
 */
export function chatPreviewRuns(markdown: string): ChatPreviewRun[] {
  const lines: Array<PreviewSpan[] | null> = [];
  let fenced = false;
  let read = 0;
  for (const line of markdown.split(/\r?\n/)) {
    if (read > PREVIEW_SOURCE_CHARS) break;
    read += line.length + 1;
    if (FENCE.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) {
      lines.push([{ kind: "code", text: line.trimEnd() }]);
      continue;
    }
    if (line.includes("|") && TABLE_DIVIDER.test(line)) continue;
    const row = TABLE_ROW.exec(line);
    if (row) {
      const cells = row[1]!
        .split("|")
        .map((cell) => stripReplyMarkdownToPlainText(cell))
        .filter((cell) => cell.length > 0);
      lines.push(cells.length > 0 ? [{ kind: "text", text: cells.join(" · ") }] : null);
      continue;
    }
    const kind = HEADING.test(line) ? "heading" : QUOTE.test(line) ? "quote" : "text";
    const spans = lineSpans(line.replace(DETAILS_TAG, ""), kind);
    if (spans.length === 0) {
      lines.push(null);
      continue;
    }
    const ordered = kind === "text" ? ORDERED.exec(line) : null;
    const marker =
      kind !== "text" ? "" : BULLET.test(line) ? "• " : ordered ? `${ordered[1]}. ` : "";
    lines.push(marker ? [{ kind: "text", text: marker }, ...spans] : spans);
  }
  const runs: Array<{ kind: ChatPreviewRun["kind"]; text: string }> = [];
  let length = 0;
  let gap = false;
  for (const line of lines) {
    if (length >= PREVIEW_SOURCE_CHARS) break;
    if (line === null) {
      gap = runs.length > 0;
      continue;
    }
    line.forEach((span, index) => {
      const last = runs.at(-1);
      const lead = index === 0 && last ? (gap ? "\n\n" : "\n") : "";
      if (last) last.text += lead;
      length += lead.length;
      const text = span.text.slice(0, Math.max(0, PREVIEW_SOURCE_CHARS - length));
      length += text.length;
      if (last && last.kind === span.kind) last.text += text;
      else if (text.length > 0) runs.push({ kind: span.kind, text });
    });
    gap = false;
  }
  return runs;
}

/**
 * The part of a reply its preview reads. A streaming reply's preview ends at its last finished
 * line or sentence, so it changes a few times a paragraph rather than with every token, and stops
 * changing once past what a preview can show.
 */
export function chatPreviewSource(markdown: string, streaming: boolean): string {
  if (!streaming) {
    const end = markdown.indexOf("\n", PREVIEW_SOURCE_CHARS);
    return end === -1 ? markdown : markdown.slice(0, end);
  }
  const head = markdown.slice(0, PREVIEW_SOURCE_CHARS);
  let end = 0;
  for (const match of head.matchAll(STREAM_BREAK)) end = match.index + 1;
  return end > 0 ? head.slice(0, end) : head;
}

const MARKDOWN_PUNCTUATION = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/g;

/**
 * Plain text as Markdown that renders it as written: punctuation escaped, leading spaces kept
 * without starting a code block, and each line break a hard break, so a typed message can use
 * the native selectable Markdown view.
 */
export function chatPlainTextMarkdown(text: string): string {
  return text
    .split(/\r?\n(?:[ \t]*\r?\n)+/)
    .map((paragraph) =>
      paragraph
        .split(/\r?\n/)
        .map((line) =>
          line
            .replace(MARKDOWN_PUNCTUATION, "\\$&")
            .replace(/^[ \t]+/, (lead) => "\u00A0".repeat(lead.replace(/\t/g, "  ").length)),
        )
        .join("\\\n"),
    )
    .filter((paragraph) => paragraph.trim().length > 0)
    .join("\n\n");
}
