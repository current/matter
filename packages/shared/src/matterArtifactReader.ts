import type { MatterBotArtifactDetail } from "@t3tools/contracts/matterBotArtifacts";
import { parseMarkdownWithMath } from "./markdownMath.ts";
import { prepareReaderFrame } from "./matterArtifactDocument.ts";
import { foldArtifactMedia } from "./matterArtifactMedia.ts";
import { escapeHtml, type ReaderParts, type ReaderView } from "./matterArtifactReaderPage.ts";
import { parseAndValidateMatterUiSpec, type Spec } from "./matterJsonRenderCatalog.ts";

export type ArtifactRevision = Pick<
  MatterBotArtifactDetail,
  "title" | "content" | "kind" | "version"
> & {
  followLatest: boolean;
};
type MarkdownNode = ReturnType<typeof parseMarkdownWithMath>["children"][number];
/** Source to read. Inline files are named, not spelled out: Copy and Download have them whole. */
const sourceText = (source: string) => escapeHtml(foldArtifactMedia(source).text);
const code = (source: string) => `<pre><code>${sourceText(source)}</code></pre>`;

// Emit only formatting. Even ordinary Markdown links and images must not contact another host.
function renderNode(node: MarkdownNode): string {
  const children = () => ("children" in node ? node.children.map(renderNode).join("") : "");
  switch (node.type) {
    case "paragraph":
      return `<p>${children()}</p>`;
    case "heading": {
      const level = Math.min(node.depth + 1, 6);
      return `<h${level}>${children()}</h${level}>`;
    }
    case "strong":
      return `<strong>${children()}</strong>`;
    case "emphasis":
      return `<em>${children()}</em>`;
    case "delete":
      return `<del>${children()}</del>`;
    case "break":
      return "<br>";
    case "thematicBreak":
      return "<hr>";
    case "blockquote":
      return `<blockquote>${children()}</blockquote>`;
    case "list":
      return node.ordered
        ? `<ol start="${node.start ?? 1}">${children()}</ol>`
        : `<ul>${children()}</ul>`;
    case "listItem": {
      if (node.checked == null) return `<li>${children()}</li>`;
      return `<li class="task"><input type="checkbox" disabled${node.checked ? " checked" : ""}>${children()}</li>`;
    }
    case "table": {
      const [header, ...body] = node.children.map((row, index) => {
        const tag = index === 0 ? "th" : "td";
        return `<tr>${row.children.map((cell) => `<${tag}>${renderNode(cell)}</${tag}>`).join("")}</tr>`;
      });
      return `<div class="scroll"><table><thead>${header ?? ""}</thead><tbody>${body.join("")}</tbody></table></div>`;
    }
    case "code":
    case "math":
      return code(node.value);
    case "inlineMath":
    case "inlineCode":
      return `<code>${escapeHtml(node.value)}</code>`;
    case "image":
    case "imageReference":
      return escapeHtml(node.alt ?? "");
    case "footnoteReference":
      return `<sup>${escapeHtml(node.label ?? node.identifier)}</sup>`;
    case "footnoteDefinition":
      return `<aside>${escapeHtml(node.label ?? node.identifier)}. ${children()}</aside>`;
    case "text":
    case "html":
      return escapeHtml(node.value);
    default:
      return children();
  }
}

function documentBody({ content, title }: ArtifactRevision) {
  try {
    const { children } = parseMarkdownWithMath(foldArtifactMedia(content).text);
    const first = children[0];
    if (
      first?.type === "heading" &&
      first.children.length === 1 &&
      first.children[0]?.type === "text" &&
      first.children[0].value === title
    )
      children.shift();
    return children.map(renderNode).join("");
  } catch {
    // Pathological nesting can exceed the parser's stack.
    return code(content);
  }
}

const base64 = (text: string) => {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let at = 0; at < bytes.length; at += 32_768)
    binary += String.fromCharCode(...bytes.subarray(at, at + 32_768));
  return btoa(binary);
};

function preparePreview(kind: "html" | "react", content: string) {
  try {
    return prepareReaderFrame(kind, content);
  } catch {
    return null;
  }
}

const specText = (spec: Spec) =>
  JSON.stringify(spec)
    .replaceAll("<", "\\u003c")
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029");

function prepareView(revision: ArtifactRevision): ReaderView<string> {
  const { kind, content } = revision;
  if (kind === "doc") return { type: "doc", body: documentBody(revision) };
  const source = sourceText(content);
  if (kind === "ui") {
    const result = parseAndValidateMatterUiSpec(content);
    return result.ok
      ? { type: "ui", source, spec: specText(result.spec) }
      : { type: "source", source };
  }
  const frame = preparePreview(kind, content);
  if (!frame) return { type: "source", source };
  const { css, markup } = frame;
  return { ...frame, type: "frame", source, css: escapeHtml(css), markup: escapeHtml(markup) };
}

/** The slow half: everything about a page that depends on what its author wrote. */
export function prepareReaderPage(revision: ArtifactRevision): ReaderParts<string> {
  const { kind, title, version, followLatest, content } = revision;
  return { kind, title, version, followLatest, data: base64(content), view: prepareView(revision) };
}

/** The same without reading the source, for one that takes too long. */
export function prepareSourcePage(revision: ArtifactRevision): ReaderParts<string> {
  const { kind, title, version, followLatest, content } = revision;
  const view: ReaderView<string> =
    kind === "doc"
      ? { type: "doc", body: code(content) }
      : { type: "source", source: sourceText(content) };
  return { kind, title, version, followLatest, data: base64(content), view };
}
