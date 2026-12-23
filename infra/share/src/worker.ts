import {
  isHostedPageId,
  parseHostedPagePath,
  SHARE_PAGE_KEY_HEADER,
} from "@t3tools/shared/matterShareHost";
import { CALLER_HEADER } from "./Account.ts";
import { type Env, LIMITS } from "./env.ts";
import { json, readBody, refuse } from "./http.ts";
import { bearer, identify, identifyErasure, sameSecret } from "./identity.ts";
import {
  LEGAL,
  homePage,
  missingPage,
  REPORT_REASONS,
  reportedPage,
  reportPage,
} from "./sitePages.ts";

export { Account } from "./Account.ts";
export { Desk } from "./Desk.ts";
export { Page } from "./Page.ts";

const isAllowed = async (limiter: RateLimit | undefined, request: Request) =>
  !limiter ||
  (await limiter.limit({ key: request.headers.get("cf-connecting-ip") ?? "none" })).success;

async function pages(request: Request, env: Env, path: string) {
  if (!(await isAllowed(env.WRITES, request))) return refuse("too_often");
  const id = path.slice("/v1/pages/".length);
  const key = request.headers.get(SHARE_PAGE_KEY_HEADER);
  if (request.method === "DELETE" && key && isHostedPageId(id)) {
    const refusal = await env.PAGES.getByName(id).endWithKey(key);
    return refusal ? refuse(refusal) : json({ id });
  }
  const token = bearer(request);
  const caller = token ? await identify(env, token) : null;
  if (!caller) return refuse("sign_in");
  const headers = new Headers(request.headers);
  headers.set(CALLER_HEADER, JSON.stringify(caller));
  return env.ACCOUNTS.getByName(caller.account).fetch(new Request(request, { headers }));
}

async function admin(request: Request, env: Env, path: string) {
  const token = bearer(request);
  if (!env.ADMIN_TOKEN || !token || !(await sameSecret(token, env.ADMIN_TOKEN)))
    return missingPage(env);
  const [, , what, id = "", action] = path.split("/").map(decodeURIComponent);
  const route = `${request.method} ${what}${action ? ` ${action}` : ""}`;
  if (what === "pages" && !isHostedPageId(id)) return refuse("invalid");
  if (what === "accounts" && !id) return refuse("invalid");
  const page = () => env.PAGES.getByName(id);
  const account = () => env.ACCOUNTS.getByName(id);
  switch (route) {
    case "GET reports":
      return json({ reports: await env.DESK.getByName("desk").list() });
    case "DELETE reports":
      return json({ cleared: await env.DESK.getByName("desk").clear(id) });
    case "GET pages":
      return json({ page: await page().describe() });
    case "POST pages disable":
    case "POST pages enable":
      return json({ found: await page().hold("page", action === "disable") });
    case "GET accounts":
      return json(await account().describe());
    case "POST accounts disable":
    case "POST accounts enable":
      await account().setDisabled(action === "disable");
      return json(await account().describe());
    case "DELETE accounts":
      await account().erase(id);
      return json({ erased: true });
    default:
      return refuse("invalid");
  }
}

async function report(request: Request, env: Env, id: string) {
  if (request.method === "GET") return reportPage(env, id);
  if (request.method !== "POST") return missingPage(env);
  if (!(await isAllowed(env.REPORTS, request))) return reportedPage(env, "too_often");
  const body = await readBody(request, LIMITS.reportBytes);
  if (!body) return reportedPage(env, "too_long");
  const form = new URLSearchParams(new TextDecoder().decode(body));
  const field = (name: string, max: number) => (form.get(name) ?? "").trim().slice(0, max);
  const reason = field("reason", 40);
  if (!(reason in REPORT_REASONS)) return reportPage(env, id);
  const page = await env.PAGES.getByName(id).describe();
  if (!page || page.over) return reportedPage(env, "ended");
  const saved = await env.DESK.getByName("desk").report({
    page: id,
    account: page.account,
    title: page.title,
    reason,
    details: field("details", 2_000),
    contact: field("contact", 200),
  });
  return reportedPage(env, saved ? "saved" : "full");
}

async function route(request: Request, env: Env) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (url.origin !== env.SHARE_ORIGIN)
    return url.host === new URL(env.SHARE_ORIGIN).host
      ? Response.redirect(`${env.SHARE_ORIGIN}${path}`, 308)
      : missingPage(env);
  if (path === "/v1/pages" || path.startsWith("/v1/pages/")) return pages(request, env, path);
  if (path === "/v1/account" && request.method === "DELETE") {
    const token = bearer(request);
    const account = token ? await identifyErasure(env, token) : null;
    if (!account) return refuse("sign_in");
    await env.ACCOUNTS.getByName(account).erase(account);
    return json({ erased: true });
  }
  if (path.startsWith("/admin/")) return admin(request, env, path);
  const reported = path.startsWith("/report/") ? path.slice("/report/".length) : "";
  if (isHostedPageId(reported)) return report(request, env, reported);
  if (request.method !== "GET" && request.method !== "HEAD") return missingPage(env);
  if (path === "/") return homePage(env);
  if (path === "/terms") return Response.redirect(LEGAL.terms, 302);
  if (path === "/privacy") return Response.redirect(LEGAL.privacy, 302);
  const target = parseHostedPagePath(path);
  if (!target) return missingPage(env);
  if (!(await isAllowed(env.VISITS, request))) return missingPage(env, 429);
  const query = target.name ? `?name=${target.name}` : "";
  return env.PAGES.getByName(target.id).fetch(`https://page/${query}`);
}

export default {
  async fetch(request, env) {
    try {
      return await route(request, env);
    } catch (error) {
      // Never the address: whoever has it can open the page.
      console.error("Request failed", error instanceof Error ? error.message : "unknown");
      return new URL(request.url).pathname.startsWith("/v1/")
        ? json({ error: "unavailable" }, 503)
        : missingPage(env, 503);
    }
  },
} satisfies ExportedHandler<Env>;
