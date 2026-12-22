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
