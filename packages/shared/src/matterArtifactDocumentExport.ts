import { foldArtifactMedia } from "./matterArtifactMedia.ts";
import { MAX_TABLE_CELLS } from "./matterArtifactTable.ts";
import { parseMarkdownWithMath } from "./markdownMath.ts";

export type DocumentNode = ReturnType<typeof parseMarkdownWithMath>["children"][number];

export function documentNodes(content: string) {
  return parseMarkdownWithMath(foldArtifactMedia(content).text).children;
}

const invalidText = /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu;

// Only text nodes receive authored data. Exports never use authored markup or resource targets.
export function escapeText(value: string) {
  return value
    .replace(invalidText, "�")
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

const pdfStyle = `
body { orphans: 2; widows: 2 }
h1,h2,h3,h4,h5,h6 { margin: 1.3em 0 .45em; break-inside: avoid }
h1 { font-size: 22pt }
h2 { font-size: 16pt }
h3 { font-size: 13pt }
h4,h5,h6 { font-size: 11pt }
body > :first-child { margin-top: 0 }
ol,ul { padding-inline-start: 1.75em; margin-block: .4em .8em }
ol { list-style-position: inside; padding-inline-start: .5em }
li { margin-block: .25em }
pre { padding: .6em .8em; border: .5pt solid #ccc }
pre,code { white-space: break-spaces; overflow-wrap: anywhere }
table { font-size: 10pt; line-height: 1.35; font-variant-numeric: tabular-nums }
thead { display: table-header-group; break-inside: avoid }
th { border-bottom: 1pt solid #555 }
.center { text-align: center }
.right { text-align: right }
.left { text-align: left }
dl { border-top: 1pt solid #999; padding-top: .5em }
dt { font-weight: bold; break-after: avoid }
dd { margin: 0 0 .6em 1em; min-height: 1em }
`;

function tooManyLines(value: string) {
  return value.split(/\r\n?|[\n\u2028\u2029]/, 5001).length > 5000;
}

function checkPdfSource(title: string, content: string) {
  if (title.length > 1024 || content.length > 256 * 1024) {
    throw new Error("Document too long for PDF export");
  }
  if (tooManyLines(content) || content.split(/\r\n?|\n/).some((line) => line.length > 16_384)) {
    throw new Error("Document too long for PDF export");
  }
  if (title.search(invalidText) !== -1 || content.search(invalidText) !== -1) {
    throw new Error("Unsupported characters in PDF document");
  }
}

function needsStackedRows(rows: string[][], width: number) {
  // At 10pt on A4, reserve room for a repeating header and a whole row below it.
  return rows.some((row, i) => {
    const limit = (i === 0 ? 120 : 480) / width;
    return row.some(
      (cell) =>
        /[\r\n\t\u2028\u2029]|<br>/.test(cell) || cell.replace(/<[^>]+>/g, "").length > limit,
    );
  });
}

export function artifactPrintPage(
  title: string,
  source: string,
  options?: { readonly pdf?: boolean },
): string {
  const content = foldArtifactMedia(source).text;
  const pdf = options?.pdf === true;
  if (pdf) checkPdfSource(title, content);
  let cells = 0;
  let nodes = 0;
  let repeatedLabels = 0;

  function printTable(node: Extract<DocumentNode, { type: "table" }>, depth: number) {
    const width = node.children[0]?.children.length ?? 0;
    if (pdf) {
      if (!width || width > 32 || node.children.some((row) => row.children.length !== width)) {
        throw new Error("Unsupported table width for PDF export");
      }
      cells += width * node.children.length;
      if (cells > MAX_TABLE_CELLS) throw new Error("Too many table cells for PDF export");
    }
    const rows = node.children.map((row) => row.children.map((cell) => printNode(cell, depth + 2)));
    const header = rows[0] ?? [];
    if (pdf && (width > 6 || depth > 2 || needsStackedRows(rows, width))) {
      if (rows.length === 1) return `<ol>${header.map((cell) => `<li>${cell}</li>`).join("")}</ol>`;
      repeatedLabels += header.join("").length * (rows.length - 2);
      if (repeatedLabels > 128 * 1024) throw new Error("Table labels too long for PDF export");
      return rows
        .slice(1)
        .map((row) => {
          const fields = row.map((cell, i) => `<dt>${i + 1}. ${header[i]}</dt><dd>${cell}</dd>`);
          return `<dl>${fields.join("")}</dl>`;
        })
        .join("");
    }
    const markup = rows.map((row, index) => {
      const tag = index === 0 ? "th" : "td";
      const data = row.map((cell, i) => {
        const align = pdf && node.align?.[i];
        return `<${tag}${align ? ` class="${align}"` : ""}>${cell}</${tag}>`;
      });
      return `<tr>${data.join("")}</tr>`;
    });
    return `<table><thead>${markup[0] ?? ""}</thead><tbody>${markup.slice(1).join("")}</tbody></table>`;
  }

  function printNode(node: DocumentNode, depth: number): string {
    if (pdf && (++nodes > 20_000 || depth > 16)) {
      throw new Error("Document too complex for PDF export");
    }
    if (node.type === "table") return printTable(node, depth);
    const children =
      "children" in node ? node.children.map((child) => printNode(child, depth + 1)).join("") : "";
    const text = escapeText(nodeText(node));
    switch (node.type) {
      case "heading":
        return `<h${node.depth}>${children}</h${node.depth}>`;
      case "paragraph":
        return `<p>${children}</p>`;
      case "blockquote":
        return `<blockquote>${children}</blockquote>`;
      case "strong":
        return `<strong>${children}</strong>`;
      case "emphasis":
        return `<em>${children}</em>`;
      case "delete":
        return `<del>${children}</del>`;
      case "inlineCode":
      case "inlineMath":
      case "html":
        return `<code>${text}</code>`;
      case "code":
      case "math":
        return `<pre><code>${text}</code></pre>`;
      case "break":
        return "<br>";
      case "thematicBreak":
        return "<hr>";
      case "list":
        return node.ordered
          ? `<ol start="${node.start ?? 1}">${children}</ol>`
          : `<ul>${children}</ul>`;
      case "listItem":
        if (pdf && node.checked != null)
          return `<li>[${node.checked ? "x" : " "}] ${children}</li>`;
        return `<li>${text}${children}</li>`;
      default:
        return text + children;
    }
  }

  const body = documentNodes(content)
    .map((node) => printNode(node, 0))
    .join("");
  if (
    pdf &&
    (body.length > 1024 * 1024 || tooManyLines(body) || !body.replace(/<[^>]+>/g, "").trim())
  ) {
    throw new Error("Unsupported PDF document size");
  }
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${escapeText(title)}</title>
<style>
@page { ${pdf ? "size: A4; " : ""}margin: 18mm }
body { margin: 0; font: 11pt/1.5 system-ui, sans-serif; color: #161616; overflow-wrap: anywhere }
h1,h2,h3,h4,h5,h6 { line-height: 1.2; break-after: avoid }
p { margin: 0 0 .75em; white-space: pre-line }
blockquote { margin-inline: 0; padding-left: 1em; border-left: 2pt solid #999 }
li > p:first-child { display: inline }
pre,code { font: 10pt/1.45 monospace; white-space: pre-wrap; tab-size: 4 }
table { border-collapse: collapse; width: 100%; table-layout: fixed; margin-block: 1em }
tr { break-inside: avoid }
thead { break-after: avoid }
th,td { border: .5pt solid #aaa; padding: 4pt 6pt; text-align: start; vertical-align: top }
${pdf ? pdfStyle : ""}</style></head><body>${body}</body></html>`;
}
