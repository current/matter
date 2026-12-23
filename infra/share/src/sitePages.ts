import { cspHash } from "@t3tools/shared/matterArtifactDocument";
import { MATTER_MARK_PATH, MATTER_MARK_VIEW_BOX } from "@t3tools/shared/matterMark";
import type { Env } from "./env.ts";
import { html } from "./http.ts";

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
.draft{padding:10px 14px;border:1px solid var(--line);border-radius:10px;font-size:14px}
footer{max-width:620px;margin:0 auto 48px;padding:0 22px;color:var(--muted);font-size:14px;display:flex;flex-wrap:wrap;gap:4px 16px}
fieldset{margin:0 0 20px;padding:0;border:0}legend,label.head{display:block;margin-bottom:6px;font-weight:600;font-size:15px}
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
<footer><a href="/">About shared pages</a><a href="/terms">Terms</a><a href="/privacy">Privacy</a></footer></body></html>`,
    `${policy} ${form ? "'self'" : "'none'"}`,
    status,
  );
}

const mail = ({ ABUSE_EMAIL }: Env) => {
  const address = escape(ABUSE_EMAIL);
  return `<a href="mailto:${address}">${address}</a>`;
};
const approved = ({ TERMS_DATE }: Env) =>
  TERMS_DATE
    ? `<p class="quiet">In force since ${escape(TERMS_DATE)}.</p>`
    : `<p class="draft">Draft. These words are not in force yet.</p>`;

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

export const termsPage = (env: Env) =>
  sitePage(
    "Terms for shared pages",
    `${approved(env)}
<p>These terms are for pages shared from Matter on this address.</p>
<h2>What you share is yours</h2>
<p>You keep every right you have in your page. You let us store it and show it to anyone who opens its link, until the link ends. We use it for nothing else.</p>
<h2>What you may not share</h2>
<ul><li>Anything that breaks the law, or someone else’s rights.</li>
<li>Pages that pretend to be another person, company or service, or that try to get passwords, payment details or money by deceit.</li>
<li>Someone’s private details without their permission.</li>
<li>Threats, harassment, or sexual content involving minors.</li>
<li>Malware, or help in spreading it.</li></ul>
<h2>What we may do</h2>
<p>We may turn off a page, or sharing for an account, when it breaks these terms, puts others at risk or overloads the service. If you think we got it wrong, write to ${mail(env)}.</p>
<h2>What we don’t promise</h2>
<p>The service is free and comes as it is. It can be slow, unavailable or end, and there are limits on how much one account can share. Keep your own copy: Matter keeps the original on your computer.</p>
<h2>Report a page</h2>
<p>Choose Report at the bottom of the page, or write to ${mail(env)}.</p>`,
  );

export const privacyPage = (env: Env) =>
  sitePage(
    "Privacy for shared pages",
    `${approved(env)}
<h2>If you share a page</h2>
<p>When you choose Create link in Matter, we store:</p>
<ul><li>the page itself: its title, its text and any pictures or sound in it</li>
<li>the name you gave the link, when the page was last saved and when the link ends</li>
<li>the ID of your Matter account and of the computer you shared from</li></ul>
<p>If the page changes in Matter while the link is on, the newer version replaces the stored one. Nothing else from your chats or your computer is sent.</p>
<h2>How long we keep it</h2>
<p>Until the link ends: on the date you picked, or as soon as you stop sharing, put the page in the trash or delete its chat or bot. Deleting your Matter account deletes every page you shared. The page stops opening at once. Our host, Cloudflare, can keep recovery copies for up to 30 days after that; they are used only to repair the service.</p>
<h2>Delete what you shared</h2>
<p>In Matter, open Settings, then Sharing &amp; access. It lists every page you share here, with Stop sharing beside it. If you can’t use Matter any more, write to ${mail(env)}.</p>
<h2>If you open a page</h2>
<p>We set no cookies, use no analytics and keep no list of visitors. What you type or pick in a page stays in your browser and is gone when you close it. Cloudflare handles your request and sees your IP address, which is also used for a moment to stop floods of requests.</p>
<p>Anyone who has a link can open its page. Search engines are asked to leave these pages out.</p>
<h2>If you report a page</h2>
<p>We store what you write, and your email address if you give one, until the report is dealt with. The person who shared the page doesn’t see it.</p>
<h2>Questions</h2>
<p>Write to ${mail(env)}.</p>`,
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
