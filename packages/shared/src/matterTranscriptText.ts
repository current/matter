export function fileName(title: string) {
  const stem = title
    .normalize()
    .replace(/[^\p{L}\p{M}\p{N} _()-]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  // Keep even four-byte characters whole and leave room for the suffix.
  return (Array.from(stem).slice(0, 55).join("").trimEnd() || "Matter") + " - conversation.md";
}

export function singleLine(value: string) {
  return value.replace(/\s+/g, " ").trim();
}

// GFM can autolink even backslash-escaped URLs. Keep these lines in literal spans
// with a delimiter longer than any backtick run in the original.
export function literal(value: string) {
  if (/:\/\/|www\.|\S@\S|[`[\]<>\\]/i.test(value)) {
    let width = 1;
    for (const run of value.matchAll(/`+/g)) width = Math.max(width, run[0].length + 1);
    const fence = "`".repeat(width);
    return `${fence} ${value} ${fence}`;
  }
  return value
    .replace(/[*_#~|$&]/g, "\\$&")
    .replace(/^([ \t]*)([-+=])/, "$1\\$2")
    .replace(/^([ \t]*\d{1,9})([.)])/, "$1\\$2");
}

export function attachmentName(name: string) {
  return singleLine(name.split(/[\\/]/).at(-1) ?? "");
}

export function messageBody(text: string, files: readonly string[], label: string) {
  const content = [];
  if (text)
    content.push(
      text
        .split(/\r\n?|\n/)
        .map(literal)
        .join("  \n"),
    );
  if (files.length) {
    content.push(
      "**" + literal(singleLine(label)) + "**",
      files.map((file) => "- " + literal(file)).join("\n"),
    );
  }
  return content;
}
