import * as ByteSize from "effect/ByteSize";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { HttpClient, HttpIncomingMessage } from "effect/http";
import { parse, type DefaultTreeAdapterTypes } from "parse5";
import * as PublicHttp from "../../mcp/McpWebhookTransport.ts";
import { extractWatchValue } from "./matterRoutineExtract.ts";

// No webhook test exceptions. The client checks DNS again at connect time.
const transport = PublicHttp.make([]);
class WebError extends Schema.TaggedError<WebError>()("WebError", { message: Schema.String }) {}
const isWebError = Schema.is(WebError);
const badUrl = () =>
  new WebError({ message: "Use a public HTTP or HTTPS URL without credentials or a custom port." });

function pageUrl(input: string, base?: URL) {
  if (!URL.canParse(input, base?.href)) return;
  const url = new URL(input, base);
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.port) return;
  url.hash = "";
  return url;
}

const readPage = Effect.fn("BotWeb.readPage")(
  function* (input: string) {
    const client = yield* HttpClient.HttpClient;
    let url = pageUrl(input);
    for (let redirects = 0; redirects <= 4; redirects++) {
      if (!url) return yield* badUrl();
      yield* transport.check(url).pipe(Effect.mapError(badUrl));
      const response = yield* client.get(url.href, {
        headers: {
          "user-agent": "Mozilla/5.0 (compatible; MatterBot/1.0)",
          accept: "text/html, text/plain, application/json, application/xhtml+xml",
          "accept-encoding": "identity",
        },
      });
      if ([301, 302, 303, 307, 308].includes(response.status) && response.headers.location) {
        url = pageUrl(response.headers.location, url);
        continue;
      }
      if (response.status < 200 || response.status >= 300)
        return yield* new WebError({ message: `The site returned HTTP ${response.status}.` });
      const type = response.headers["content-type"] ?? "text/plain";
      if (
        !/^(?:text\/(?:plain|html|markdown|csv|xml)|application\/(?:[\w.-]+\+)?(?:json|xml))(?:\s*;|$)/i.test(
          type,
        )
      )
        return yield* new WebError({ message: "This page is not a readable text document." });
      const body = yield* response.text.pipe(
        Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(2_000_000)),
      );
      return { url: url.href, body, type };
    }
    return yield* new WebError({ message: "Too many redirects." });
  },
  Effect.provide(transport.layerClient),
  Effect.timeout("12 seconds"),
  Effect.mapError((error) =>
    isWebError(error)
      ? error
      : new WebError({
          message:
            error._tag === "TimeoutError"
              ? "The web request timed out."
              : "Couldn't read this site. Check the URL and try a page under 2 MB.",
        }),
  ),
);

type Node = DefaultTreeAdapterTypes.Node;
type Element = DefaultTreeAdapterTypes.Element;
const attr = (element: Element, name: string) => element.attrs.find((a) => a.name === name)?.value;
function* descendants(root: Node): Generator<Node> {
  const stack = [root];
  while (stack.length) {
    const node = stack.pop()!;
    yield node;
    if ("childNodes" in node) {
      for (let i = node.childNodes.length - 1; i >= 0; --i) stack.push(node.childNodes[i]!);
    }
  }
}
function label(node: Element, max: number) {
  let text = "";
  for (const child of descendants(node)) {
    if ("value" in child) text += child.value;
    if (text.length >= max) break;
  }
  return text.replace(/\s+/g, " ").trim().slice(0, max);
}
const searchEndpoint = new URL("https://html.duckduckgo.com/html/");
const fallbackEndpoint = new URL("https://www.bing.com/search");
export function searchResults(body: string, limit: number) {
  const hits: Array<{ title: string; url: string; snippet: string }> = [];
  let pending: (typeof hits)[number] | undefined;
  for (const node of descendants(parse(body))) {
    if (!("tagName" in node)) continue;
    const classes = attr(node, "class")?.split(/\s+/);
    if (classes?.includes("b_algo") && node.tagName === "li") {
      let url: URL | undefined;
      let title = "";
      let snippet = "";
      for (const child of descendants(node)) {
        if (!("tagName" in child)) continue;
        if (child.tagName === "a" && child.parentNode?.nodeName === "h2") {
          const href = attr(child, "href");
          if (!href) break;
          url = pageUrl(href, fallbackEndpoint);
          const wrapped =
            url?.hostname === fallbackEndpoint.hostname && url.pathname === "/ck/a"
              ? url.searchParams.get("u")
              : null;
          if (wrapped?.startsWith("a1"))
            url = pageUrl(Buffer.from(wrapped.slice(2), "base64url").toString());
          title = label(child, 250);
        }
        if (child.tagName === "p") {
          snippet = label(child, 500);
          break;
        }
      }
      if (url && title && url.href.length <= 4096) hits.push({ title, url: url.href, snippet });
      if (hits.length >= limit) break;
    } else if (classes?.includes("result__a")) {
      if (hits.length >= limit) break;
      pending = undefined;
      const href = attr(node, "href");
      const link = href && pageUrl(href, searchEndpoint);
      if (!link) continue;
      const target = /(^|\.)duckduckgo\.com$/.test(link.hostname)
        ? pageUrl(link.searchParams.get("uddg") ?? "")
        : link;
      const title = label(node, 250);
      if (
        !target ||
        !title ||
        target.href.length > 4096 ||
        hits.some((hit) => hit.url === target.href)
      )
        continue;
      pending = { title, url: target.href, snippet: "" };
      hits.push(pending);
    } else if (pending && classes?.includes("result__snippet")) {
      pending.snippet = label(node, 500);
      pending = undefined;
    }
  }
  return hits;
}

export const searchWeb = Effect.fn("BotWeb.search")(function* (query: string, limit = 5) {
  for (const endpoint of [searchEndpoint, fallbackEndpoint]) {
    const url = new URL(endpoint);
    url.searchParams.set("q", query);
    const response = yield* readPage(url.href).pipe(Effect.result);
    if (response._tag === "Failure") continue;
    const { body } = response.success;
    const hits = searchResults(body, limit);
    if (hits.length || /no-results|no results found/i.test(body)) return hits;
  }
  return yield* new WebError({
    message: "Search is unavailable. Try another source or fetch a known URL.",
  });
});

export const fetchWeb = Effect.fn("BotWeb.fetch")(function* (input: string) {
  const { url, body, type } = yield* readPage(input);
  const page = yield* Effect.try({
    try: () => extractWatchValue(body, type, { kind: "page" }),
    catch: () => new WebError({ message: "Couldn't parse this document." }),
  });
  if (!("value" in page) || !page.value)
    return yield* new WebError({ message: "No readable text on this page." });
  return { url, text: page.value.slice(0, 24000), truncated: page.value.length > 24000 };
});
