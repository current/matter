import {
  documentNodes,
  escapeText,
  nodeText,
  type DocumentNode,
} from "@t3tools/shared/matterArtifactDocumentExport";

function printNode(node: DocumentNode): string {
  if (node.type === "table") {
    const rows = node.children.map((row, index) => {
      const tag = index === 0 ? "th" : "td";
      const cells = row.children.map((cell) => `<${tag}>${printNode(cell)}</${tag}>`);
      return `<tr>${cells.join("")}</tr>`;
    });
    return `<table><thead>${rows[0] ?? ""}</thead><tbody>${rows.slice(1).join("")}</tbody></table>`;
  }
  const children = "children" in node ? node.children.map(printNode).join("") : "";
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
      return `<li>${text}${children}</li>`;
    default:
      return text + children;
  }
}

export function artifactPrintPage(title: string, content: string) {
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${escapeText(title)}</title>
<style>
@page { margin: 18mm }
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
</style></head><body>${documentNodes(content).map(printNode).join("")}</body></html>`;
}

export async function printArtifact(view: Window, title: string, content: string) {
  // oxlint-disable-next-line react/iframe-missing-sandbox -- Set before insertion, allowing print and parent access only.
  const frame = view.document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-same-origin allow-modals");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;left:-10000px;top:0;width:800px;height:1000px;border:0";
  frame.srcdoc = artifactPrintPage(title, content);
  let timer: number | undefined;
  const cleanup = () => {
    view.clearTimeout(timer);
    frame.remove();
  };
  try {
    await new Promise<void>((resolve, reject) => {
      frame.onload = () => resolve();
      frame.onerror = reject;
      view.document.body.append(frame);
    });
    const target = frame.contentWindow;
    if (!target?.print) throw new Error("Print unavailable");
    // Some browsers return before the print dialog closes, others omit afterprint on cancel.
    timer = view.setTimeout(cleanup, 60000);
    target.addEventListener("afterprint", cleanup, { once: true });
    target.print();
  } catch (error) {
    cleanup();
    throw error;
  }
}
