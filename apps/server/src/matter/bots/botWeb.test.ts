import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { fetchWeb, parsePage, searchRequests, searchResults } from "./botWeb.ts";

it.effect("rejects credentials, special IPs and non-web protocols before opening a socket", () =>
  Effect.gen(function* () {
    for (const url of [
      "file:///etc/hosts",
      "https://user:pass@example.com",
      "http://127.1",
      "http://10.0.0.1",
      "http://[::ffff:127.0.0.1]",
      "http://[::1]",
      "http://169.254.169.254",
      "http://168.63.129.16",
      "http://100.100.100.200",
      "http://0x7f000001/",
    ]) {
      expect((yield* Effect.flip(fetchWeb(url))).message, url).toContain("public HTTP");
    }
  }),
);

it("sends the entire multi-word query and requested count to both search APIs", () => {
  const query = 'best coffee shops "North Loop" Minneapolis + cafés & tea #1';
  const requests = searchRequests(query, 4);
  expect(
    requests.map(({ url, body }) => [url, JSON.parse(new TextDecoder().decode(body.body))]),
  ).toEqual([
    ["https://api.context.dev/v1/web/search", { query, numResults: 4 }],
    ["https://api.firecrawl.dev/v2/search", { query, limit: 4 }],
  ]);
});

it("reads both JSON formats and filters invalid and duplicate URLs before limiting hits", () => {
  const results = [
    null,
    { title: 42, url: "https://example.org/" },
    ...[
      "javascript:alert(0)",
      "/relative",
      "https://user:pass@example.org/",
      "https://example.org:8080/",
      "http://localhost/",
      "http://127.1/",
      "http://[::ffff:127.0.0.1]/",
      "https://example.org/" + "x".repeat(4096),
    ].map((url) => ({ title: "Bad", url })),
    { title: " Forecast ", url: "https://weather.gov/#today", description: "Light\n snow" },
    { title: "Duplicate", url: "https://weather.gov/#tomorrow" },
    { title: "Hourly", url: "https://weather.gov/hourly" },
    { title: "Extra", url: "https://example.com/" },
  ];
  for (const payload of [{ results }, { success: true, data: { web: results } }]) {
    expect(searchResults(JSON.stringify(payload), 2)).toEqual([
      { title: "Forecast", url: "https://weather.gov/", snippet: "Light snow" },
      { title: "Hourly", url: "https://weather.gov/hourly", snippet: "" },
    ]);
  }
});

it("distinguishes an empty search from an error or a challenge page", () => {
  expect(searchResults('{"results":[]}', 5)).toEqual([]);
  expect(searchResults('{"success":false,"data":{"web":[]}}', 5)).toBeUndefined();
  expect(searchResults("<html>Verify you are human</html>", 5)).toBeUndefined();
});

it.effect("reads RSS XML and HTML as text without executing markup", () =>
  Effect.gen(function* () {
    const feed = yield* parsePage(
      `<?xml version="1.0"?><rss version="2.0"><channel><item>
        <title>Clouds &amp; snow</title>
        <link>https://weather.gov/</link>
        <description>Light snow today</description>
      </item></channel></rss>`,
      "application/rss+xml",
    );
    expect(feed.text).toBe("Clouds & snow\nhttps://weather.gov/\nLight snow today");
    const page = yield* parsePage(
      "<p>Light <b>snow</b> today</p><script>ignore()</script>",
      "text/html",
    );
    expect(page.text).toBe("Light snow today");
  }),
);

it.effect("fails fast on JS-walled x.com and twitter.com hosts without fetching", () =>
  Effect.gen(function* () {
    for (const url of [
      "https://x.com/user/status/1234567890",
      "https://www.x.com/user",
      "https://mobile.x.com/user/status/1234567890",
      "https://twitter.com/user/status/1234567890",
      "https://mobile.twitter.com/user",
    ]) {
      expect((yield* Effect.flip(fetchWeb(url))).message, url).toBe(
        "x.com blocks direct page fetch; rely on the search snippets and direct status links you already found.",
      );
    }
  }),
);
