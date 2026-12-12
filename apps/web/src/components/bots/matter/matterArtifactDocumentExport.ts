import { parseMarkdownWithMath } from "@t3tools/shared/markdownMath";

export type DocumentNode = ReturnType<typeof parseMarkdownWithMath>["children"][number];

export function documentNodes(content: string) {
  return parseMarkdownWithMath(content).children;
}

// Only text nodes receive authored data. Neither export copies HTML, URLs or image sources into markup.
export function escapeText(value: string) {
  return value
    .replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "�")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

export function nodeText(node: DocumentNode) {
  if (node.type === "image" || node.type === "imageReference") return node.alt ?? "";
  if (node.type === "footnoteReference" || node.type === "footnoteDefinition") {
    return "[" + (node.label ?? node.identifier) + "] ";
  }
  if (node.type === "listItem" && node.checked != null) return node.checked ? "☑ " : "☐ ";
  if (node.type === "break") return "\n";
  return "value" in node ? node.value : "";
}
