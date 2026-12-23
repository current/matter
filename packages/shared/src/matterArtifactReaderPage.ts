import {
  ARTIFACT_MEDIA_POLICY,
  type ArtifactFrameScript,
  cspHash,
  frameScriptHashes,
  frameShell,
  readerFramePolicy,
} from "./matterArtifactFrame.ts";
import { ARTIFACT_ANSWER_HIDDEN, ARTIFACT_ANSWER_MAX } from "./matterArtifactPage.ts";
import { hostedUiShareScript, uiShareScript, uiShareStyles } from "./matterArtifactUiShare.ts";
import { MATTER_MARK_PATH, MATTER_MARK_VIEW_BOX } from "./matterMark.ts";

/** The page around a shared artifact. It only puts prepared parts in place, so it needs no parser. */

/** A framed page's parts, already escaped for the attribute they go in. */
export interface ReaderFrame<T> {
  readonly css: T;
  readonly markup: T;
  readonly styleHash: string | null;
  readonly scripts: ReadonlyArray<ArtifactFrameScript>;
  readonly answer: boolean;
}
export type ReaderView<T> =
  | { readonly type: "doc"; readonly body: T }
  | { readonly type: "ui"; readonly source: T; readonly spec: T }
  | ({ readonly type: "frame"; readonly source: T } & ReaderFrame<T>)
  | { readonly type: "source"; readonly source: T };
export interface ReaderParts<T> {
  readonly kind: "doc" | "html" | "react" | "ui";
  readonly title: string;
  readonly version: number;
  readonly followLatest: boolean;
  /** The source as it was written, in base64. */
  readonly data: T;
  readonly view: ReaderView<T>;
}

export const escapeHtml = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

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
  label.textContent = copied ? button.dataset.said : 'Copy failed';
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

// Written before the page and shown after it: what someone wrote can leave tags open, and whatever
// follows would end up inside them. Matched by its place, which nothing in the page can have.
const footerStyles = `
:root{--foot-h:30px}
body>footer{display:flex;position:relative;z-index:1;align-items:center;justify-content:center;gap:7px;height:var(--foot-h);padding:0 12px;background:var(--bar);border-top:1px solid var(--line);color:var(--muted);font:450 12px/1 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif}
body:not(.is-preview){display:flex;flex-direction:column;min-height:100dvh;reading-flow:flex-visual}
body:not(.is-preview)>main{width:100%;isolation:isolate}
body:not(.is-preview)>header{flex:none}
body:not(.is-preview)>footer{flex:none;order:1;margin-top:auto}
body>footer a{color:inherit;padding:8px 2px;text-underline-offset:2px}
body>footer a:hover{color:var(--ink)}
body.is-preview>footer{position:fixed;right:0;bottom:0;left:0;z-index:10}
body.is-preview #stage{bottom:var(--foot-h)}
@media(pointer:coarse){:root{--foot-h:40px}body>footer a{padding:12px 6px}}
@media print{body>footer{display:none}}
`;

/** A page Matter hosts for its users: it says who made it and how to report it, and opens nothing. */
export interface HostedReader {
  readonly madeWithHref: string;
  readonly reportHref: string;
}

let hashes: Record<
  "style" | "copy" | "preview" | "uiStyle" | "uiScript" | "hostedUiScript" | "footer",
  string
>;
const fixedHashes = () =>
  (hashes ??= {
    style: cspHash(styles),
    copy: cspHash(copyScript),
    preview: cspHash(previewScript),
    uiStyle: cspHash(uiShareStyles),
    uiScript: cspHash(uiShareScript),
    hostedUiScript: cspHash(hostedUiShareScript),
    footer: cspHash(footerStyles),
  });

/** What Copy and Download hold: the source, which for a document isn't the text on screen. */
const LANGUAGE = { doc: "Markdown", html: "HTML", ui: "JSON", react: "JSX" };
const SUFFIX = { doc: "md", html: "html.txt", ui: "json", react: "jsx.txt" };
const UNAVAILABLE = {
  react: "Only simple JSX with local data and built-in controls can run offline.",
  ui: "This UI artifact contains invalid JSON or unsupported components.",
  html: "This page needs visible HTML that works without scripts or external files.",
};

function viewPieces<T>({ kind, view }: ReaderParts<T>, title: string): ReadonlyArray<string | T> {
  switch (view.type) {
    case "doc":
      return [
        `<main class="document"><h1 dir="auto">${title}</h1><article>`,
        view.body,
        "</article></main>",
      ];
    case "ui":
      return [
        `<main class="ui-stage" id="ui-stage"><div id="matter-ui-root"></div></main>
<main class="source" id="source" hidden><pre><code>`,
        view.source,
        `</code></pre></main>
<script type="application/json" id="matter-ui-spec">`,
        view.spec,
        "</script>",
      ];
    case "frame": {
      const { css, markup, styleHash, scripts, source } = view;
      const policy = readerFramePolicy(styleHash, scripts);
      const shell = frameShell({ policy, styled: styleHash !== null, scripts, saved: "{}" });
      return [
        `<div id="stage"><iframe id="frame" title="${title}" sandbox="allow-scripts" referrerpolicy="no-referrer" srcdoc="${escapeHtml(shell.head)}`,
        css,
        escapeHtml(shell.scripts),
        markup,
        `"></iframe></div>
<main class="source" id="source" hidden><pre><code>`,
        source,
        "</code></pre></main>",
      ];
    }
    case "source":
      return [
        `<main class="source" id="source"><p class="notice"><strong>Preview unavailable.</strong> ${UNAVAILABLE[kind === "doc" ? "html" : kind]} You can still read, copy or download the source.</p><pre><code>`,
        view.source,
        "</code></pre></main>",
      ];
  }
}

/** The page someone who opens a link gets, in order, and the only policy it may run under. */
export function assembleReaderPage<T>(parts: ReaderParts<T>, hosted?: HostedReader) {
  const hash = fixedHashes();
  const { kind, version, followLatest, view, data } = parts;
  const frame = view.type === "frame" ? view : null;
  const isUi = view.type === "ui";
  const scripts = [
    hash.copy,
    ...(frame ? [hash.preview, ...frameScriptHashes(frame.scripts)] : []),
    ...(isUi ? [hosted ? hash.hostedUiScript : hash.uiScript] : []),
  ];
  const sheets = [hash.style, frame?.styleHash, isUi && hash.uiStyle, hosted && hash.footer].filter(
    Boolean,
  );
  const sandbox =
    isUi && !hosted
      ? "allow-scripts allow-downloads allow-popups allow-popups-to-escape-sandbox"
      : "allow-scripts allow-downloads";
  // The framed page inherits this policy, so its pictures need the same permission here.
  const media = frame ? ` ${ARTIFACT_MEDIA_POLICY};` : "";
  const csp = `default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; sandbox ${sandbox}; style-src ${sheets.join(" ")};${media} script-src ${scripts.join(" ")}`;
  const title = escapeHtml(parts.title);
  const meta = `${title} · v${version} · ${followLatest ? "Follows latest" : "Fixed snapshot"}`;
  const stem = parts.title.replace(/[^\p{L}\p{M}\p{N}_ ()-]+/gu, " ").trim();
  const filename = Array.from(stem).slice(0, 55).join("").trimEnd() || "Artifact";
  const footer = hosted
    ? `<footer><a href="${escapeHtml(hosted.madeWithHref)}">Made with Matter</a><span aria-hidden="true">·</span><a href="${escapeHtml(hosted.reportHref)}">Report</a></footer>\n`
    : "";
  // Also at the top, since browsers can't show the end of a page that is millions of lines tall. A
  // framed page scrolls by itself, so its footer is always there.
  const topReport = hosted && !frame ? `<a href="${escapeHtml(hosted.reportHref)}">Report</a>` : "";
  const pieces: Array<string | T> = [
    `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex, nofollow, noarchive, nosnippet">
<title>${title} · Matter</title><style>${styles}</style>${isUi ? `<style>${uiShareStyles}</style>` : ""}${hosted ? `<style>${footerStyles}</style>` : ""}</head>
<body${frame ? ' class="is-preview"' : ""}><header class="ribbon"><div class="brand" title="${meta}"><svg aria-hidden="true" width="14" height="16" viewBox="${MATTER_MARK_VIEW_BOX}"><path fill="currentColor" fill-rule="evenodd" d="${MATTER_MARK_PATH}"/></svg><span class="wordmark">Matter</span><span class="sep" aria-hidden="true">/</span><span class="title" dir="auto">${title}</span></div>
<nav aria-label="Artifact actions">${frame || isUi ? `<button type="button" data-toggle aria-pressed="false">${brackets}<span>Source</span></button>` : ""}${frame?.answer ? `<button type="button" data-copy-answer data-said="Answer copied" disabled>${icon("M4 12l5 5L20 6")}<span role="status">Copy answer</span></button>` : ""}<button type="button" data-copy data-said="${LANGUAGE[kind]} copied">${icon("M8 8h12v13H8z M15 5V3H3v13h2")}<span role="status">Copy</span></button>
<a download="${filename} v${version}.${SUFFIX[kind]}" href="data:text/plain;charset=utf-8;base64,`,
    data,
    `">${icon("M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4")}<span>Download</span></a>${topReport}</nav></header>
${footer}`,
    ...viewPieces(parts, title),
    `
<script>${copyScript}</script>${frame ? `<script>${previewScript}</script>` : ""}${isUi ? `<script>${hosted ? hostedUiShareScript : uiShareScript}</script>` : ""}</body></html>`,
  ];
  return { pieces, csp };
}
