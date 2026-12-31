import * as NodeNet from "node:net";
import * as ByteSize from "effect/ByteSize";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";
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
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (
    /(^|\.)localhost\.?$/i.test(host) ||
    (NodeNet.isIP(host) && !PublicHttp.isGloballyRoutable(host))
  )
    return;
  url.hash = "";
  return url;
}

const JS_WALLED_SOCIAL_HOST = /(?:^|\.)(?:x|twitter)\.com\.?$/i;

function isJsWalledSocialHost(hostname: string) {
  return JS_WALLED_SOCIAL_HOST.test(hostname.replace(/^\[|\]$/g, ""));
}

const readPage = Effect.fn("BotWeb.readPage")(
  function* (input: string, payload?: HttpBody.Uint8Array) {
    const client = yield* HttpClient.HttpClient;
    let url = pageUrl(input);
    for (let redirects = 0; redirects <= 4; redirects++) {
      if (!url) return yield* badUrl();
      if (!payload && isJsWalledSocialHost(url.hostname)) {
        return yield* new WebError({
          message:
            "x.com blocks direct page fetch; rely on the search snippets and direct status links you already found.",
        });
      }
      yield* transport.check(url).pipe(Effect.mapError(badUrl));
      const headers = {
        "user-agent": "Mozilla/5.0 (compatible; MatterBot/1.0)",
        accept: payload
          ? "application/json"
          : "text/html, text/plain, application/json, application/xhtml+xml",
        "accept-encoding": "identity",
      };
      const response = yield* payload
        ? client.post(url.href, { headers, body: payload })
        : client.get(url.href, { headers });
      if (
        !payload &&
        [301, 302, 303, 307, 308].includes(response.status) &&
        response.headers.location
      ) {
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

export function searchRequests(query: string, limit: number) {
  return [
    {
      url: "https://api.context.dev/v1/web/search",
      body: HttpBody.jsonUnsafe({ query, numResults: limit }),
    },
    { url: "https://api.firecrawl.dev/v2/search", body: HttpBody.jsonUnsafe({ query, limit }) },
  ];
}

const decodeSearch = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Union([
      Schema.Struct({ results: Schema.Array(Schema.Unknown) }),
      Schema.Struct({
        success: Schema.Literal(true),
        data: Schema.Struct({ web: Schema.Array(Schema.Unknown) }),
      }),
    ]),
  ),
);
const isHit = Schema.is(
  Schema.Struct({
    title: Schema.String,
    url: Schema.String,
    description: Schema.optionalKey(Schema.NullOr(Schema.String)),
  }),
);

export function searchResults(body: string, limit: number) {
  const response = decodeSearch(body);
  if (response._tag === "None") return;
  const results = "results" in response.value ? response.value.results : response.value.data.web;
  const hits: Array<{ title: string; url: string; snippet: string }> = [];
  for (const result of results) {
    if (!isHit(result) || result.url.length > 4096) continue;
    const url = pageUrl(result.url);
    const title = result.title.replace(/\s+/g, " ").trim().slice(0, 250);
    if (!url || !title || url.href.length > 4096 || hits.some((hit) => hit.url === url.href))
      continue;
    const snippet = (result.description ?? "").replace(/\s+/g, " ").trim().slice(0, 500);
    hits.push({ title, url: url.href, snippet });
    if (hits.length >= limit) break;
  }
  return hits;
}

export const searchWeb = Effect.fn("BotWeb.search")(function* (query: string, limit = 5) {
  let empty = false;
  for (const request of searchRequests(query, limit)) {
    const response = yield* readPage(request.url, request.body).pipe(Effect.result);
    if (response._tag === "Failure") continue;
    const hits = searchResults(response.success.body, limit);
    if (!hits) continue;
    if (hits.length) return hits;
    empty = true;
  }
  if (empty) return [];
  return yield* new WebError({
    message: "Search is unavailable. Try another source or fetch a known URL.",
  });
});

export const parsePage = Effect.fn("BotWeb.parsePage")(function* (body: string, type: string) {
  const page = yield* Effect.try({
    try: () => extractWatchValue(body, type, { kind: "page" }),
    catch: () => new WebError({ message: "Couldn't parse this document." }),
  });
  if (!("value" in page) || !page.value)
    return yield* new WebError({ message: "No readable text on this page." });
  return { text: page.value.slice(0, 24000), truncated: page.value.length > 24000 };
});

export const fetchWeb = Effect.fn("BotWeb.fetch")(function* (input: string) {
  const { url, body, type } = yield* readPage(input);
  return { url, ...(yield* parsePage(body, type)) };
});
