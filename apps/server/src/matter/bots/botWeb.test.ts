import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { fetchWeb, searchResults } from "./botWeb.ts";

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
it("unwraps search redirects, strips markup, ignores unsafe links and limits hits", () => {
  const body = `<a class="result__a" href="javascript:alert(0)">Bad</a>
    <a href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org%2F" class="result__a">Clouds &amp; snow</a>
    <a class="result__snippet">Light <b>snow</b> today</a>
    <a class="result__a" href="https://example.com">More</a>`;
  expect(searchResults(body, 1)).toEqual([
    { title: "Clouds & snow", url: "https://example.org/", snippet: "Light snow today" },
  ]);
  const target = Buffer.from("https://weather.gov/").toString("base64url");
  expect(
    searchResults(
      `<li class="b_algo"><h2><a href="https://www.bing.com/ck/a?u=a1${target}">NWS</a></h2><p>Forecast</p></li>`,
      1,
    ),
  ).toEqual([{ title: "NWS", url: "https://weather.gov/", snippet: "Forecast" }]);
});
