import type { MatterBotArtifactDetail } from "@t3tools/contracts";
import { parseMarkdownWithMath } from "@t3tools/shared/markdownMath";
import { MATTER_MARK_PATH, MATTER_MARK_VIEW_BOX } from "@t3tools/shared/matterMark";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

type Revision = Pick<MatterBotArtifactDetail, "title" | "content" | "kind" | "version">;
type MarkdownNode = ReturnType<typeof parseMarkdownWithMath>["children"][number];
const escape = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const code = (source: string) => `<pre><code>${escape(source)}</code></pre>`;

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
      return `<code>${escape(node.value)}</code>`;
    case "image":
    case "imageReference":
      return escape(node.alt ?? "");
    case "footnoteReference":
      return `<sup>${escape(node.label ?? node.identifier)}</sup>`;
    case "footnoteDefinition":
      return `<aside>${escape(node.label ?? node.identifier)}. ${children()}</aside>`;
    case "text":
    case "html":
      return escape(node.value);
    default:
      return children();
  }
}

function documentBody({ content, title, kind }: Revision) {
  if (kind !== "doc") return code(content);
  try {
    const { children } = parseMarkdownWithMath(content);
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

const styles = `
:root{color-scheme:light dark;--paper:#fff;--ink:#1d1d1f;--muted:#626268;--line:#e5e5e8;--fill:#f5f5f7;--hover:#ebebee;--accent:#3478f6}
@media(prefers-color-scheme:dark){
  :root{--paper:#171717;--ink:#f3f3f5;--muted:#adadb3;--line:#343436;--fill:#222224;--hover:#303033;--accent:#4c8dff}
}
*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);font:17px/1.65 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif}
header,nav,a,button,b{display:flex;align-items:center;gap:7px}
header{max-width:1152px;margin:auto;padding:16px clamp(16px,4vw,40px);justify-content:space-between}
b{font-size:17px;letter-spacing:-.035em;font-weight:650}
a,button{padding:0 12px;height:34px;font:500 14px system-ui;color:inherit;text-decoration:none;border:0;border-radius:8px;cursor:pointer;background:var(--fill)}
a:hover,button:hover{background:var(--hover)}
:focus-visible{outline:3px solid var(--accent);outline-offset:3px}
main{max-width:752px;margin:clamp(28px,6vw,72px) auto 96px;padding:0 22px;overflow-wrap:anywhere}
main.source{max-width:1000px}
small{font-size:14px;color:var(--muted);font-weight:500}
h1,h2,h3,h4,h5,h6{line-height:1.22;letter-spacing:-.025em;margin:1.6em 0 .5em;font-weight:650;text-wrap:balance}
h1{font-size:clamp(30px,5vw,40px);letter-spacing:-.04em;margin:7px 0 0}
h2{font-size:1.48em}h3{font-size:1.2em}h4,h5,h6{font-size:1em}
article{border-top:1px solid var(--line);margin-top:26px;padding-top:26px}
article>:first-child,li p{margin-top:0}
p{margin:.7em 0 1.1em}
blockquote{border-left:3px solid var(--line);color:var(--muted);margin:1.4em 0;padding-left:1em}
hr{border:0;border-top:1px solid var(--line);margin:2em 0}
ol,ul{padding-left:1.5em}li{margin:.3em 0}li p{margin-bottom:.3em}
.task{list-style:none;position:relative}.task input{position:absolute;left:-1.9em;top:.3em}
aside{color:var(--muted);font-size:.88em}aside p{display:inline}
code{font: .87em/1.6 ui-monospace,"SFMono-Regular",Consolas,monospace;background:var(--fill);padding:.14em .32em;border-radius:5px}
pre,.scroll{overflow:auto;border-radius:12px;margin:1.3em 0;border:1px solid var(--line)}
pre{background:var(--fill);padding:18px;line-height:1.5;tab-size:2;white-space:pre-wrap}pre code{padding:0}
table{width:100%;border-collapse:collapse;text-align:start;font-size:.94em}
th,td{padding:9px 14px;text-align:start;min-width:7em;border-bottom:1px solid var(--line)}
th{background:var(--fill);font-weight:600}tbody tr:last-child td{border:0}
textarea{position:fixed;top:0;left:-9999px}
@media(pointer:coarse){a,button{height:44px}}
@media(max-width:420px){header{padding:12px 16px}a,button{padding:0 10px}nav svg{display:none}main{padding:0 18px}}
@media print{nav{display:none}main{margin:0;max-width:none}.scroll{overflow:visible}}
`;

const copyScript = `
const button = document.querySelector('button');
let reset;
button.addEventListener('click', async () => {
  const data = document.querySelector('a').href.split(',')[1];
  const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
  const source = new TextDecoder('utf-8', {ignoreBOM:true}).decode(bytes);
  let copied = false;
  try {
    await navigator.clipboard.writeText(source);
    copied = true;
  } catch {
    const field = document.createElement('textarea');
    field.readOnly = true;
    field.value = source;
    document.body.append(field);
    field.select();
    try { copied = document.execCommand('copy'); } catch { copied = false; }
    field.remove();
    button.focus();
  }
  const label = button.querySelector('span');
  label.textContent = copied ? 'Copied' : 'Copy failed';
  clearTimeout(reset);
  reset = setTimeout(() => { label.textContent = 'Copy'; }, 2200);
});
`;

const icon = (path: string) =>
  `<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
const formats = { doc: "Document", html: "HTML source", react: "React source" };

export const readerResponse = Effect.gen(function* () {
  const digest = yield* Digest.Digest;
  const hash = (text: string) =>
    digest
      .digest(Digest.sha256, Buffer.from(text))
      .pipe(Effect.map((bytes) => `'sha256-${Buffer.from(bytes).toString("base64")}'`));
  const policy = `default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; sandbox allow-scripts allow-downloads; style-src ${yield* hash(styles)}; script-src ${yield* hash(copyScript)}`;
  return (revision: Revision) => {
    const { kind, content, version } = revision;
    const title = escape(revision.title);
    const stem = revision.title.replace(/[^\p{L}\p{M}\p{N}_ ()-]+/gu, " ").trim();
    const filename = Array.from(stem).slice(0, 55).join("").trimEnd() || "Artifact";
    const suffix = kind === "doc" ? "md" : kind === "html" ? "html.txt" : "jsx.txt";
    const data = Buffer.from(content).toString("base64");
    const page = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · Matter</title><style>${styles}</style></head>
<body><header><b><svg aria-hidden="true" width="21" height="23" viewBox="${MATTER_MARK_VIEW_BOX}"><path fill="currentColor" fill-rule="evenodd" d="${MATTER_MARK_PATH}"/></svg>Matter</b>
<nav aria-label="Artifact actions"><button type="button">${icon("M8 8h12v13H8z M15 5V3H3v13h2")}<span role="status">Copy</span></button>
<a download="${filename} v${version}.${suffix}" href="data:text/plain;charset=utf-8;base64,${data}">${icon("M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4")}Download</a></nav></header>
<main class="${kind === "doc" ? "document" : "source"}"><small>${formats[kind]} &nbsp;·&nbsp; Version ${version} &nbsp;·&nbsp; Read only</small>
<h1 dir="auto">${title}</h1><article>${documentBody(revision)}</article></main>
<script>${copyScript}</script></body></html>`;
    return HttpServerResponse.text(page, {
      contentType: "text/html; charset=utf-8",
      headers: {
        "content-security-policy": policy,
        "referrer-policy": "no-referrer",
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
        "x-robots-tag": "noindex, nofollow, noarchive",
      },
    });
  };
});
