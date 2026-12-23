import { cspHash } from "@t3tools/shared/matterArtifactDocument";
import { MATTER_MARK_PATH, MATTER_MARK_VIEW_BOX } from "@t3tools/shared/matterMark";
import type { Env } from "./env.ts";
import { html } from "./http.ts";

/** Published by the site from infra/share/legal. */
export const LEGAL = {
  terms: "https://matter.pm/terms",
  privacy: "https://matter.pm/privacy",
} as const;

const styles = `
:root{color-scheme:light dark;--paper:#fff;--ink:#18181b;--muted:#63636b;--line:rgba(0,0,0,.14);--fill:#f4f4f6}
@media(prefers-color-scheme:dark){:root{--paper:#141415;--ink:#f3f3f5;--muted:#a0a0a8;--line:rgba(255,255,255,.16);--fill:#1f1f22}}
*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif}
main{max-width:620px;margin:clamp(32px,8vw,88px) auto 64px;padding:0 22px}
svg{display:block;margin-bottom:20px}
h1{margin:0 0 .5em;font-size:26px;line-height:1.2;letter-spacing:-.02em;font-weight:650;text-wrap:balance}
h2{margin:1.8em 0 .3em;font-size:17px;letter-spacing:-.01em}
p,ul{margin:.5em 0 1em}ul{padding-left:1.3em}
a{color:inherit;text-underline-offset:2px}
.quiet{color:var(--muted)}
footer{max-width:620px;margin:0 auto 48px;padding:0 22px;color:var(--muted);font-size:14px;display:flex;flex-wrap:wrap;gap:4px 16px}
fieldset{margin:0 0 20px;padding:0;border:0}legend,label.head{display:block;padding:0;margin-bottom:6px;font-weight:600;font-size:15px}
.pick{display:flex;gap:10px;align-items:baseline;padding:5px 0}
textarea,input[type=email]{display:block;width:100%;margin-bottom:20px;padding:9px 11px;border:1px solid var(--line);border-radius:8px;background:transparent;color:inherit;font:inherit}
button{height:36px;padding:0 16px;border:0;border-radius:8px;background:var(--ink);color:var(--paper);font:600 15px/1 inherit;font-family:inherit;cursor:pointer}
input{accent-color:var(--ink)}
:focus-visible{outline:2px solid var(--ink);outline-offset:2px}
`;
const policy = `default-src 'none'; base-uri 'none'; frame-ancestors 'none'; style-src ${cspHash(styles)}; form-action`;

const escape = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");

function sitePage(title: string, body: string, { status = 200, form = false } = {}) {
  return html(
    `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · Matter</title><style>${styles}</style></head>
<body><main><svg aria-hidden="true" width="24" height="27" viewBox="${MATTER_MARK_VIEW_BOX}"><path fill="currentColor" fill-rule="evenodd" d="${MATTER_MARK_PATH}"/></svg>
<h1>${title}</h1>
${body}</main>
<footer><a href="/">About shared pages</a><a href="${LEGAL.terms}">Terms</a><a href="${LEGAL.privacy}">Privacy</a></footer></body></html>`,
    `${policy} ${form ? "'self'" : "'none'"}`,
    status,
  );
}

const mail = ({ ABUSE_EMAIL }: Env) => {
  const address = escape(ABUSE_EMAIL);
  return `<a href="mailto:${address}">${address}</a>`;
};
export function missingPage(env: Env, status: 404 | 429 | 503 = 404) {
  if (status === 429)
    return sitePage("Too many visits at once", "<p>Wait a minute, then open the link again.</p>", {
      status,
    });
  if (status === 503)
    return sitePage(
      "This page can’t be opened right now",
      `<p>Try again in a few minutes. If it keeps happening, write to ${mail(env)}.</p>`,
      { status },
    );
  return sitePage(
    "This page isn’t here",
    "<p>The link may have ended, or part of it may be missing. Ask the person who sent it for a new one.</p>",
    { status },
  );
}

export const homePage = (env: Env) =>
  sitePage(
    "Pages people share from Matter",
    `<p><a href="https://matter.pm">Matter</a> is an app for working with coding agents. People use it to make documents, tables and small pages, and can share one with a link.</p>
<p>What a page says comes from the person who shared it, not from Matter. A page can’t load anything from other sites, send what you type anywhere, or set cookies.</p>
<p>To report a page, open it and choose Report at the bottom, or write to ${mail(env)}.</p>`,
  );

export const REPORT_REASONS: Record<string, string> = {
  scam: "It’s a scam, or pretends to be someone else",
  private: "It shows someone’s private details",
  harmful: "It’s threatening, abusive or illegal",
  rights: "It uses my work without permission",
  other: "Something else",
};

export const reportPage = (env: Env, id: string) =>
  sitePage(
    "Report this page",
    `<p>We read every report. The person who shared the page won’t see yours.</p>
<form method="post" action="/report/${id}">
<fieldset><legend>What’s wrong with it?</legend>
${Object.entries(REPORT_REASONS)
  .map(
    ([value, label]) =>
      `<label class="pick"><input type="radio" name="reason" value="${value}" required><span>${label}</span></label>`,
  )
  .join("\n")}</fieldset>
<label class="head" for="details">Anything we should know?</label>
<textarea id="details" name="details" rows="4" maxlength="2000"></textarea>
<label class="head" for="contact">Your email, if you want an answer</label>
<input id="contact" type="email" name="contact" maxlength="200" autocomplete="email">
<button>Send report</button></form>
<p class="quiet">You can also write to ${mail(env)}.</p>`,
    { form: true },
  );

const REPORTED = {
  saved: ["Thank you", "Your report is in. We’ll look at the page."],
  ended: ["This page has already ended", "Nobody can open it any more."],
  full: ["We couldn’t save your report", "Send it by email instead."],
  too_long: ["Your report is too long", "Go back and shorten it."],
  too_often: ["Too many reports at once", "Wait a minute, then send yours again."],
} as const;

export function reportedPage(env: Env, outcome: keyof typeof REPORTED) {
  const [title, words] = REPORTED[outcome];
  const status = { saved: 200, ended: 410, full: 507, too_long: 413, too_often: 429 }[outcome];
  return sitePage(title, `<p>${words}</p><p class="quiet">Our address is ${mail(env)}.</p>`, {
    status,
  });
}
