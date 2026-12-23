import type { MatterBotArtifactDetail } from "@t3tools/contracts";
import { parseMarkdownWithMath } from "./markdownMath.ts";
import {
  ARTIFACT_MEDIA_POLICY,
  buildReaderArtifactDocument,
  cspHash,
} from "./matterArtifactDocument.ts";
import { foldArtifactMedia } from "./matterArtifactMedia.ts";
import { ARTIFACT_ANSWER_HIDDEN, ARTIFACT_ANSWER_MAX } from "./matterArtifactPage.ts";
import {
  parseUiShareSpec,
  serializeUiSpecForScriptTag,
  uiShareScript,
  uiShareStyles,
} from "./matterArtifactUiShare.ts";
import { MATTER_MARK_PATH, MATTER_MARK_VIEW_BOX } from "./matterMark.ts";

export type ArtifactRevision = Pick<
  MatterBotArtifactDetail,
  "title" | "content" | "kind" | "version"
> & {
  followLatest: boolean;
};
type MarkdownNode = ReturnType<typeof parseMarkdownWithMath>["children"][number];
const escape = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
/** Source to read. Inline files are named, not spelled out: Copy and Download have them whole. */
const code = (source: string) =>
  `<pre><code>${escape(foldArtifactMedia(source).text)}</code></pre>`;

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

const styles = `
:root{color-scheme:light dark;--ribbon-h:36px;--paper:#fff;--bar:rgba(250,250,251,.92);--ink:#18181b;--muted:#6e6e73;--sep:#c7c7cc;--line:rgba(0,0,0,.08);--fill:#f4f4f6;--hover:rgba(0,0,0,.06);--accent:#3478f6}
@media(prefers-color-scheme:dark){
  :root{--paper:#141415;--bar:rgba(22,22,24,.92);--ink:#f3f3f5;--muted:#98989f;--sep:#48484f;--line:rgba(255,255,255,.09);--fill:#1f1f22;--hover:rgba(255,255,255,.08);--accent:#4c8dff}
}
*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.65 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif}
[hidden]{display:none!important}
.ribbon{display:flex;align-items:center;justify-content:space-between;gap:12px;height:var(--ribbon-h);padding:0 max(12px,env(safe-area-inset-right)) 0 max(12px,env(safe-area-inset-left));background:var(--bar);border-bottom:1px solid var(--line);-webkit-backdrop-filter:saturate(180%) blur(12px);backdrop-filter:saturate(180%) blur(12px)}
.brand{display:flex;align-items:center;gap:6px;min-width:0;font-size:12.5px;line-height:1}
.brand svg{flex:none;opacity:.88}
.wordmark{font-weight:600;letter-spacing:-.02em;flex:none}
.sep{color:var(--sep);flex:none}
.title{color:var(--muted);font-weight:450;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.ribbon nav{display:flex;align-items:center;gap:2px;flex:none}
.ribbon a,.ribbon button{display:inline-flex;align-items:center;gap:5px;height:24px;padding:0 8px;border:0;border-radius:6px;background:transparent;color:var(--muted);font:500 12px/1 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;text-decoration:none;cursor:pointer;white-space:nowrap;transition:background .12s ease,color .12s ease}
.ribbon a:hover,.ribbon button:hover,.ribbon button[aria-pressed="true"]{background:var(--hover);color:var(--ink)}
.ribbon button:disabled{opacity:.5;cursor:default}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
body.is-preview{overflow:hidden;height:100dvh}
body.is-preview .ribbon{position:fixed;top:0;left:0;right:0;z-index:10;transition:transform .22s cubic-bezier(.32,.72,0,1),opacity .18s ease}
body.is-preview.scrolled .ribbon:not(:focus-within){transform:translateY(-100%);opacity:0;pointer-events:none}
#stage{position:fixed;top:var(--ribbon-h);right:0;bottom:0;left:0;transition:top .22s cubic-bezier(.32,.72,0,1)}
body.is-preview.scrolled #stage{top:0}
#stage iframe{display:block;width:100%;height:100%;border:0;background:#fff;color-scheme:light}
main.document{max-width:720px;margin:clamp(28px,6vw,64px) auto 96px;padding:0 22px;overflow-wrap:anywhere}
main.source{max-width:960px;margin:20px auto 72px;padding:0 clamp(14px,3vw,24px);overflow-wrap:anywhere}
main.source pre{margin:0;background:var(--paper);font-size:14px}
main.source code{background:transparent}
.notice{margin:0 0 14px;padding:12px 16px;background:var(--fill);border:1px solid var(--line);border-radius:10px;font-size:14px;line-height:1.5;color:var(--muted)}
.notice strong{color:var(--ink)}
h1,h2,h3,h4,h5,h6{line-height:1.22;letter-spacing:-.025em;margin:1.6em 0 .5em;font-weight:650;text-wrap:balance}
h1{font-size:clamp(28px,4.5vw,38px);letter-spacing:-.035em;margin:0}
h2{font-size:1.45em}h3{font-size:1.18em}h4,h5,h6{font-size:1em}
article{border-top:1px solid var(--line);margin-top:22px;padding-top:24px}
article>:first-child,li p{margin-top:0}
p{margin:.7em 0 1.1em}
blockquote{border-left:3px solid var(--line);color:var(--muted);margin:1.4em 0;padding-left:1em}
hr{border:0;border-top:1px solid var(--line);margin:2em 0}
ol,ul{padding-left:1.5em}li{margin:.3em 0}li p{margin-bottom:.3em}
.task{list-style:none;position:relative}.task input{position:absolute;left:-1.9em;top:.3em}
aside{color:var(--muted);font-size:.88em}aside p{display:inline}
code{font:.87em/1.6 ui-monospace,"SFMono-Regular",Consolas,monospace;background:var(--fill);padding:.14em .32em;border-radius:5px}
pre,.scroll{overflow:auto;border-radius:10px;margin:1.3em 0;border:1px solid var(--line)}
pre{background:var(--fill);padding:16px 18px;line-height:1.5;tab-size:2;white-space:pre-wrap}pre code{padding:0}
table{width:100%;border-collapse:collapse;text-align:start;font-size:.94em}
th,td{padding:9px 14px;text-align:start;min-width:7em;border-bottom:1px solid var(--line)}
th{background:var(--fill);font-weight:600}tbody tr:last-child td{border:0}
textarea{position:fixed;top:0;left:-9999px}
@media(pointer:coarse){:root{--ribbon-h:40px}.ribbon a,.ribbon button{height:32px;padding:0 9px}}
@media(max-width:520px){.wordmark,.sep{display:none}.ribbon{gap:8px}.ribbon a,.ribbon button{padding:0 6px}main.document{padding:0 18px}}
@media(max-width:380px){.ribbon nav svg{display:none}}
@media(prefers-reduced-motion:reduce){.ribbon,#stage,.ribbon a,.ribbon button{transition:none}}
@media print{.ribbon{display:none}main.document,main.source{margin:0;max-width:none}.scroll{overflow:visible}}
`;

const copyScript = `
const copyFrom = (button, read) => {
let reset;
const label = button.querySelector('span');
const name = label.textContent;
button.addEventListener('click', async () => {
  const source = read();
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
  label.textContent = copied ? 'Copied' : 'Copy failed';
  clearTimeout(reset);
  reset = setTimeout(() => { label.textContent = name; }, 2200);
});
};
copyFrom(document.querySelector('[data-copy]'), () => {
  const data = document.querySelector('a[download]').href.split(',')[1];
  const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
  return new TextDecoder('utf-8', {ignoreBOM:true}).decode(bytes);
});
`;

const bridgeScript = `(()=>{let p,r=0,y=0,m=0;const send=()=>{r=0;const s=p?y>8:y>16&&m>48;if(s!==p){p=s;parent.postMessage({t:'matter:s',s},'*');}};const on=e=>{const t=e.target;if(t===window||t===document||t===document.documentElement||t===document.body){const d=document.documentElement,b=document.body;y=scrollY||d.scrollTop||(b?b.scrollTop:0);m=Math.max(d.scrollHeight,b?b.scrollHeight:0)-innerHeight;}else if(t instanceof Element&&t.clientHeight>=innerHeight*.4){y=t.scrollTop;m=t.scrollHeight-t.clientHeight;}else return;if(!r)r=requestAnimationFrame(send);};addEventListener('scroll',on,{capture:true,passive:true});})();`;

const previewScript = `
const toggle = document.querySelector('[data-toggle]');
const stage = document.getElementById('stage');
const frame = document.getElementById('frame');
const source = document.getElementById('source');
const copyAnswer = document.querySelector('[data-copy-answer]');
let scrolled = false;
let answer = '';
if (copyAnswer) copyFrom(copyAnswer, () => answer);
window.addEventListener('message', (event) => {
  if (event.source !== frame.contentWindow) return;
  const data = event.data;
  if (copyAnswer && data?.t === 'matter:page' && typeof data.a === 'string' && data.a.length <= ${ARTIFACT_ANSWER_MAX}) {
    answer = data.a.replaceAll(${ARTIFACT_ANSWER_HIDDEN}, '');
    copyAnswer.disabled = !answer;
  }
  // The button that copies the answer stays in reach however far the page is scrolled.
  if (copyAnswer || !data || data.t !== 'matter:s' || typeof data.s !== 'boolean') return;
  scrolled = data.s;
  if (!source.hidden) return;
  document.body.classList.toggle('scrolled', scrolled);
});
toggle.addEventListener('click', () => {
  const showSource = source.hidden;
  source.hidden = !showSource;
  stage.hidden = showSource;
  document.body.classList.toggle('is-preview', !showSource);
  document.body.classList.toggle('scrolled', !showSource && scrolled);
  toggle.setAttribute('aria-pressed', String(showSource));
  toggle.querySelector('span').textContent = showSource ? 'Preview' : 'Source';
});
`;

const icon = (path: string) =>
  `<svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
const brackets = icon("m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16");

function preparePreview({ kind, content }: ArtifactRevision) {
  if (kind === "doc" || kind === "ui") return null;
  try {
    return buildReaderArtifactDocument(kind, content, { bridge: bridgeScript, page: {} });
  } catch {
    return null;
  }
}

function appBody(
  { kind, content, title }: ArtifactRevision,
  preview: ReturnType<typeof preparePreview>,
) {
  if (!preview) {
    const help =
      kind === "react"
        ? "Only simple JSX with local data and built-in controls can run offline."
        : kind === "ui"
          ? "This UI artifact contains invalid JSON or unsupported components."
          : "This page needs visible HTML that works without scripts or external files.";
    return `<main class="source" id="source"><p class="notice"><strong>Preview unavailable.</strong> ${help} You can still read, copy or download the source.</p>${code(content)}</main>`;
  }
  return `<div id="stage"><iframe id="frame" title="${escape(title)}" sandbox="${preview.sandbox}" referrerpolicy="no-referrer" srcdoc="${escape(preview.srcDoc)}"></iframe></div>
<main class="source" id="source" hidden>${code(content)}</main>`;
}

const base64 = (text: string) => {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let at = 0; at < bytes.length; at += 32_768)
    binary += String.fromCharCode(...bytes.subarray(at, at + 32_768));
  return btoa(binary);
};

const footerStyles = `
:root{--foot-h:30px}
.foot{display:flex;align-items:center;justify-content:center;gap:7px;height:var(--foot-h);padding:0 12px;background:var(--bar);border-top:1px solid var(--line);color:var(--muted);font:450 12px/1 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif}
body:not(.is-preview){display:flex;flex-direction:column;min-height:100dvh}
body:not(.is-preview)>main{width:100%}
body:not(.is-preview) .foot{flex:none;margin-top:auto}
.foot a{color:inherit;padding:8px 2px;text-underline-offset:2px}
.foot a:hover{color:var(--ink)}
body.is-preview .foot{position:fixed;right:0;bottom:0;left:0;z-index:10}
body.is-preview #stage{bottom:var(--foot-h)}
@media(pointer:coarse){:root{--foot-h:40px}.foot a{padding:12px 6px}}
@media print{.foot{display:none}}
`;

/** A page Matter hosts for its users: it says who made it and how to report it, and opens nothing. */
export interface HostedReader {
  readonly madeWithHref: string;
  readonly reportHref: string;
}

let hashes: Record<"style" | "copy" | "preview" | "uiStyle" | "uiScript" | "footer", string>;
const fixedHashes = () =>
  (hashes ??= {
    style: cspHash(styles),
    copy: cspHash(copyScript),
    preview: cspHash(previewScript),
    uiStyle: cspHash(uiShareStyles),
    uiScript: cspHash(uiShareScript),
    footer: cspHash(footerStyles),
  });

/** The page someone who opens a link gets, and the only policy it may run under. */
export function renderReaderPage(revision: ArtifactRevision, hosted?: HostedReader) {
  const hash = fixedHashes();
  const { kind, content, version } = revision;
  const preview = preparePreview(revision);
  const uiSpec = kind === "ui" ? parseUiShareSpec(content) : null;
  const scripts = [
    hash.copy,
    preview && hash.preview,
    preview?.scriptHash,
    uiSpec && hash.uiScript,
  ].filter(Boolean);
  const sheets = [
    hash.style,
    preview?.styleHash,
    uiSpec && hash.uiStyle,
    hosted && hash.footer,
  ].filter(Boolean);
  const sandbox =
    uiSpec && !hosted
      ? "allow-scripts allow-downloads allow-popups allow-popups-to-escape-sandbox"
      : "allow-scripts allow-downloads";
  // The framed page inherits this policy, so its pictures need the same permission here.
  const media = preview ? ` ${ARTIFACT_MEDIA_POLICY};` : "";
  const policy = `default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; sandbox ${sandbox}; style-src ${sheets.join(" ")};${media} script-src ${scripts.join(" ")}`;
  const title = escape(revision.title);
  const meta = `${title} · v${version} · ${revision.followLatest ? "Follows latest" : "Fixed snapshot"}`;
  const stem = revision.title.replace(/[^\p{L}\p{M}\p{N}_ ()-]+/gu, " ").trim();
  const filename = Array.from(stem).slice(0, 55).join("").trimEnd() || "Artifact";
  const suffix =
    kind === "doc" ? "md" : kind === "html" ? "html.txt" : kind === "ui" ? "json" : "jsx.txt";
  const data = base64(content);
  const body =
    kind === "doc"
      ? `<main class="document"><h1 dir="auto">${title}</h1><article>${documentBody(revision)}</article></main>`
      : uiSpec
        ? `<main class="ui-stage" id="ui-stage"><div id="matter-ui-root"></div></main>
<main class="source" id="source" hidden>${code(content)}</main>
<script type="application/json" id="matter-ui-spec">${serializeUiSpecForScriptTag(uiSpec)}</script>`
        : appBody(revision, preview);
  const footer = hosted
    ? `\n<footer class="foot"><a href="${escape(hosted.madeWithHref)}">Made with Matter</a><span aria-hidden="true">·</span><a href="${escape(hosted.reportHref)}">Report</a></footer>`
    : "";
  const page = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex, nofollow, noarchive, nosnippet">
<title>${title} · Matter</title><style>${styles}</style>${uiSpec ? `<style>${uiShareStyles}</style>` : ""}${hosted ? `<style>${footerStyles}</style>` : ""}</head>
<body${preview ? ' class="is-preview"' : ""}${hosted ? " data-plain-links" : ""}><header class="ribbon"><div class="brand" title="${meta}"><svg aria-hidden="true" width="14" height="16" viewBox="${MATTER_MARK_VIEW_BOX}"><path fill="currentColor" fill-rule="evenodd" d="${MATTER_MARK_PATH}"/></svg><span class="wordmark">Matter</span><span class="sep" aria-hidden="true">/</span><span class="title" dir="auto">${title}</span></div>
<nav aria-label="Artifact actions">${preview || uiSpec ? `<button type="button" data-toggle aria-pressed="false">${brackets}<span>Source</span></button>` : ""}${preview?.answer ? `<button type="button" data-copy-answer disabled>${icon("M4 12l5 5L20 6")}<span role="status">Copy answer</span></button>` : ""}<button type="button" data-copy>${icon("M8 8h12v13H8z M15 5V3H3v13h2")}<span role="status">Copy</span></button>
<a download="${filename} v${version}.${suffix}" href="data:text/plain;charset=utf-8;base64,${data}">${icon("M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4")}<span>Download</span></a></nav></header>
${body}${footer}
<script>${copyScript}</script>${preview ? `<script>${previewScript}</script>` : ""}${uiSpec ? `<script>${uiShareScript}</script>` : ""}</body></html>`;
  return { html: page, csp: policy };
}
