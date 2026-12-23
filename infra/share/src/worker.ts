import {
  isHostedPageId,
  parseHostedPagePath,
  SHARE_PAGE_KEY_HEADER,
} from "@t3tools/shared/matterShareHost";
import { PAGES_PATH } from "./Account.ts";
import { type Env, LIMITS } from "./env.ts";
import { html, json, readBody, refuse } from "./http.ts";
import { bearer, identify, identifyErasure, sameSecret, SHARE_PROOF_HEADER } from "./identity.ts";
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
export { Space } from "./Space.ts";

const isAllowed = async (limiter: RateLimit | undefined, request: Request) =>
  !limiter ||
  (await limiter.limit({ key: request.headers.get("cf-connecting-ip") ?? "none" })).success;

async function pages(request: Request, env: Env, path: string) {
  const id = path === PAGES_PATH ? null : path.slice(PAGES_PATH.length + 1);
  // Never read as the whole list: a damaged address must not end every page.
  if (id !== null && !isHostedPageId(id)) return refuse("invalid");
  if (!(await isAllowed(env.WRITES, request))) return refuse("too_often");
  const key = request.headers.get(SHARE_PAGE_KEY_HEADER);
  if (request.method === "DELETE" && key && id) {
    const refusal = await env.PAGES.getByName(id).endWithKey(key);
    return refusal ? refuse(refusal) : json({ id });
  }
  const token = bearer(request);
  const caller = token ? await identify(env, token) : null;
  if (!caller) return refuse("sign_in");
  const { method, headers } = request;
  const account = env.ACCOUNTS.getByName(caller.account);
  const isUpload = method === "PUT" && id !== null;
  const refusal = isUpload ? await account.refusal() : null;
  if (refusal) return refuse(refusal);
  const body = await readBody(
    request,
    isUpload
      ? {
          max: LIMITS.requestBytes,
          milliseconds: LIMITS.uploadMilliseconds,
          account: caller.account,
        }
      : { max: 0 },
  );
  if (typeof body === "string") return refuse(body);
  const proof = headers.get(SHARE_PROOF_HEADER);
  const answer = await account.answer(caller, { method, id, proof, body });
  return "refusal" in answer ? refuse(answer.refusal) : json(answer.said);
}

type Copy = { readonly tag: string; readonly body: WeakRef<Uint8Array<ArrayBuffer>[]> };
/** Everyone reading a page at the same time shares one copy of it. Each view still asks the page. */
const copies = new Map<string, Copy>();

async function open(env: Env, id: string, name: string | null) {
  const copy = copies.get(id);
  const known = copy?.body.deref();
  const page = await env.PAGES.getByName(id).open(name, copy && known ? copy.tag : null);
  const body = page?.body ?? known;
  if (!page || !body) return missingPage(env);
  if (page.body) {
    for (const [other, { body }] of copies) if (!body.deref()) copies.delete(other);
    copies.set(id, { tag: page.tag, body: new WeakRef(page.body) });
  }
  const parts = body.values();
  const stream = new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller) {
      const { value, done } = parts.next();
      if (done) controller.close();
      else controller.enqueue(value);
    },
  });
  return html(stream, page.csp);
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
      return json({ pages: await env.DESK.getByName("desk").list() });
    case "DELETE reports":
      return json({ cleared: await env.DESK.getByName("desk").clear(id) });
    case "GET space":
      return json(await env.SPACE.getByName("space").describe());
    case "GET pages":
      return json({ page: await page().describe() });
    case "POST pages disable":
    case "POST pages enable":
      return json({ found: await page().hold("page", action === "disable") });
    case "GET accounts":
      return json(await account().describe());
    case "POST accounts disable":
    case "POST accounts enable":
      await account().setDisabled(id, action === "disable");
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
  const body = await readBody(request, { max: LIMITS.reportBytes });
  if (typeof body === "string")
    return reportedPage(env, body === "too_large" ? "too_long" : "too_often");
  const form = new URLSearchParams(new TextDecoder().decode(body));
  const field = (name: string, max: number) => (form.get(name) ?? "").trim().slice(0, max);
  const reason = field("reason", 40);
  if (!(reason in REPORT_REASONS)) return reportPage(env, id);
  const outcome = await env.PAGES.getByName(id).report({
    reason,
    details: field("details", 2_000),
    contact: field("contact", 200),
  });
  return reportedPage(env, outcome);
}

async function route(request: Request, env: Env) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (url.origin !== env.SHARE_ORIGIN)
    return url.host === new URL(env.SHARE_ORIGIN).host
      ? Response.redirect(`${env.SHARE_ORIGIN}${path}`, 308)
      : missingPage(env);
  if (path === PAGES_PATH || path.startsWith(`${PAGES_PATH}/`)) return pages(request, env, path);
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
  return open(env, target.id, target.name);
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
