import type { MatterBotArtifactDetail } from "@t3tools/contracts";
import { parseMarkdownWithMath } from "@t3tools/shared/markdownMath";
import { buildReaderArtifactDocument } from "@t3tools/shared/matterArtifactDocument";
import { MATTER_MARK_PATH, MATTER_MARK_VIEW_BOX } from "@t3tools/shared/matterMark";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

export type Revision = Pick<MatterBotArtifactDetail, "title" | "content" | "kind" | "version"> & {
  followLatest: boolean;
};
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

function documentBody({ content, title }: Revision) {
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
[hidden]{display:none!important}
.app{max-width:1152px;padding:0 clamp(16px,4vw,40px);margin:26px auto 32px}
.app h1{font-size:clamp(26px,4vw,34px);margin:4px 0 22px}
.panel{border:1px solid var(--line);border-radius:14px;overflow:hidden}
#intro{display:grid;justify-items:center;text-align:center;padding:clamp(48px,10vh,100px) 20px;background:var(--fill)}
#intro>svg{width:36px;height:36px;color:var(--muted);stroke-width:1.5}
#intro h2{font-size:21px;margin:16px 0 6px}
#intro p,.notice{font-size:15px;line-height:1.5;color:var(--muted)}
#intro p{max-width:390px;margin:0 0 22px;text-wrap:pretty}
#intro nav{flex-wrap:wrap;justify-content:center;gap:10px}
#intro button,.bar button{background:var(--paper);box-shadow:0 1px 2px #0001,inset 0 0 0 1px var(--line)}
#intro button:hover,.bar button:hover{background:var(--hover)}
#intro .primary{background:#176bea;color:white;box-shadow:0 1px 2px #0002}
#intro .primary:hover{background:#115ace}
.bar,.bar strong{display:flex;align-items:center;gap:7px}
.bar{background:var(--fill);padding:9px 10px 9px 16px;border-bottom:1px solid var(--line);justify-content:space-between;flex-wrap:wrap}
.bar strong{font-size:14px;font-weight:550}
.bar button{height:31px;font-size:13px;padding:0 10px}
.bar .plain{background:transparent;box-shadow:none}
#source pre{margin:0;border:0;border-radius:0;background:var(--paper);font-size:16px}
#source code{background:transparent}
.notice{margin:0;padding:14px 18px;background:var(--fill);border-bottom:1px solid var(--line)}
.notice strong{color:var(--ink)}
iframe{display:block;width:100%;height:max(360px,calc(100dvh - 270px));border:0;background:white;color-scheme:light}
@media(max-width:540px){
  .app{margin:16px auto}.app h1{margin-bottom:16px}
  .bar{padding:7px 8px 7px 12px;gap:4px}.bar nav{gap:2px}
  .bar strong span span,.bar button svg{display:none}
  #source pre{padding:14px}
  iframe{height:max(320px,calc(100dvh - 240px))}
}
@media(max-width:350px){
  #intro nav{flex-direction:column}
  #intro button{width:100%;justify-content:center}
  .bar button{padding:0 6px}
}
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
@media(pointer:coarse){a,button,.bar button{height:44px}}
@media(max-width:420px){header{padding:12px 16px}a,button{padding:0 10px}nav svg{display:none}main{padding:0 18px}}
@media print{nav{display:none}main{margin:0;max-width:none}.scroll{overflow:visible}}
`;

const copyScript = `
const button = document.querySelector('header button');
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
const formats = { doc: "Document", html: "HTML app", react: "React app" };
const shield = icon("M12 2 4 5v6c0 5 3 8 8 11 5-3 8-6 8-11V5z M8.5 11.5l2.5 2.5 4.5-5");
const brackets = icon("m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16");
const start = icon("M6 4v16l13-8z") + "Open preview";

const previewScript = `
const intro = document.getElementById('intro');
const preview = document.getElementById('preview');
const source = document.getElementById('source');
const stage = document.getElementById('stage');
function show(panel) {
  stage.replaceChildren();
  for (const section of [intro, preview, source]) section.hidden = section !== panel;
}
function openPreview() {
  const frame = document.createElement('iframe');
  frame.title = 'Offline preview';
  frame.setAttribute('sandbox', stage.dataset.sandbox);
  frame.referrerPolicy = 'no-referrer';
  frame.srcdoc = stage.dataset.preview;
  show(preview);
  stage.append(frame);
  frame.focus();
}
for (const button of document.querySelectorAll('[data-open]')) button.addEventListener('click', openPreview);
for (const button of document.querySelectorAll('[data-source]')) {
  button.addEventListener('click', () => {
    show(source);
    source.querySelector('button').focus();
  });
}
document.getElementById('stop').addEventListener('click', () => {
  show(intro);
  intro.querySelector('button').focus();
});
show(intro);
source.querySelector('button').hidden = false;
`;

function preparePreview({ kind, content }: Revision) {
  if (kind === "doc") return null;
  try {
    return buildReaderArtifactDocument(kind, content);
  } catch {
    return null;
  }
}

function appBody({ kind, content }: Revision, preview: ReturnType<typeof preparePreview>) {
  if (!preview) {
    const help =
      kind === "react"
        ? "Only simple JSX with local data and built-in controls can run offline."
        : "This page needs visible HTML that works without scripts or external files.";
    return `<section class="panel" id="source"><p class="notice"><strong>Preview unavailable.</strong> ${help} You can still read, copy or download the source.</p>${code(content)}</section>`;
  }
  const viewSource = `<button type="button" data-source>${brackets}View source</button>`;
  return `<section class="panel" id="intro" hidden>${shield}<h2>Offline preview</h2>
<p>Try the controls in isolation. App scripts and network requests are blocked. Changes disappear when you leave the preview.</p>
<nav aria-label="Open app"><button type="button" class="primary" data-open>${start}</button>${viewSource}</nav></section>
<section class="panel" id="preview" hidden>
<div class="bar"><strong>${shield}<span>Offline<span> preview</span></span></strong>
<nav aria-label="Preview controls">${viewSource}
<button type="button" class="plain" data-open>${icon("M3 11a9 9 0 1 1 2 7M3 5v6h6")}Reset</button>
<button type="button" id="stop" aria-label="Stop preview">${icon("M5 5h14v14H5z")}Stop</button></nav></div>
<div id="stage" data-sandbox="${preview.sandbox}" data-preview="${escape(preview.srcDoc)}"></div></section>
<section class="panel" id="source"><div class="bar"><strong>${brackets}Source</strong>
<button type="button" data-open hidden>${start}</button></div>${code(content)}</section>`;
}

export const renderReaderPage = Effect.gen(function* () {
  const digest = yield* Digest.Digest;
  const hash = (text: string) =>
    digest
      .digest(Digest.sha256, Buffer.from(text))
      .pipe(Effect.map((bytes) => `'sha256-${Buffer.from(bytes).toString("base64")}'`));
  const styleHash = yield* hash(styles);
  const copyHash = yield* hash(copyScript);
  const previewHash = yield* hash(previewScript);
  return (revision: Revision) => {
    const { kind, content, version } = revision;
    const preview = preparePreview(revision);
    const scripts = [copyHash, preview && previewHash, preview?.scriptHash].filter(Boolean);
    const sheets = [styleHash, preview?.styleHash].filter(Boolean);
    const policy = `default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; sandbox allow-scripts allow-downloads; style-src ${sheets.join(" ")}; script-src ${scripts.join(" ")}`;
    const title = escape(revision.title);
    const stem = revision.title.replace(/[^\p{L}\p{M}\p{N}_ ()-]+/gu, " ").trim();
    const filename = Array.from(stem).slice(0, 55).join("").trimEnd() || "Artifact";
    const suffix = kind === "doc" ? "md" : kind === "html" ? "html.txt" : "jsx.txt";
    const data = Buffer.from(content).toString("base64");
    const page = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex, nofollow, noarchive, nosnippet">
<title>${title} · Matter</title><style>${styles}</style></head>
<body><header><b><svg aria-hidden="true" width="21" height="23" viewBox="${MATTER_MARK_VIEW_BOX}"><path fill="currentColor" fill-rule="evenodd" d="${MATTER_MARK_PATH}"/></svg>Matter</b>
<nav aria-label="Artifact actions"><button type="button">${icon("M8 8h12v13H8z M15 5V3H3v13h2")}<span role="status">Copy</span></button>
<a download="${filename} v${version}.${suffix}" href="data:text/plain;charset=utf-8;base64,${data}">${icon("M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4")}Download</a></nav></header>
<main class="${kind === "doc" ? "document" : "app"}"><small>${formats[kind]} &nbsp;·&nbsp; Version ${version} &nbsp;·&nbsp; ${revision.followLatest ? "Follows latest" : "Fixed snapshot"} &nbsp;·&nbsp; Read only</small>
<h1 dir="auto">${title}</h1>${kind === "doc" ? `<article>${documentBody(revision)}</article>` : appBody(revision, preview)}</main>
<script>${copyScript}</script>${preview ? `<script>${previewScript}</script>` : ""}</body></html>`;
    return { html: page, csp: policy };
  };
});

export const readerResponse = Effect.gen(function* () {
  const render = yield* renderReaderPage;
  return (revision: Revision) => {
    const { html, csp } = render(revision);
    return HttpServerResponse.text(html, {
      contentType: "text/html; charset=utf-8",
      headers: {
        "content-security-policy": csp,
        "referrer-policy": "no-referrer",
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
        "x-robots-tag": "noindex, nofollow, noarchive",
      },
    });
  };
});
