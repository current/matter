import { artifactControls } from "@t3tools/shared/matterArtifactJsx";
import { expect, it } from "vite-plus/test";
import {
  allowArtifactDocument,
  prepareArtifactPreview,
  prepareUiArtifactPreview,
  readArtifactPagePost,
} from "./artifactPreview";

function openFrame(kind: "html" | "react", content: string) {
  const preview = prepareArtifactPreview(kind, content);
  if (typeof preview === "string") throw new Error(preview);
  const { html } = preview;
  expect(html).toContain("default-src 'none'");
  expect(html).toContain("connect-src 'none'");
  expect(html).toContain("form-action 'none'");
  expect(html).not.toContain("<script");
  expect(html).toMatch(/srcdoc="[^"<>]*"><\/iframe>$/);
  return preview;
}

it("keeps HTML and escaped markup confined to a scriptless, offline frame", () => {
  const preview = openFrame(
    "html",
    `
    <p title='&quot;>&lt;/iframe>&lt;script>run()&lt;/script>'>A &amp; B</p>
    <a href="tel:5555555">Call</a><img src="https://example.invalid/x" alt="Logo">
    <form action="https://example.invalid"><input type="checkbox"></form>
    <script>run()</script><iframe src="file:///local"></iframe>
    <style>p{color:blue}</style>`,
  );
  expect(preview.javaScriptEnabled).toBe(false);
  expect(preview.html).toContain('sandbox=""');
  expect(preview.html.match(/script-src 'none'/g)).toHaveLength(2);
  expect(preview.html).toContain("&amp;quot;&gt;&lt;/iframe&gt;&lt;script&gt;");
  expect(preview.html).toContain("A &amp;amp; B");
  expect(preview.html).toContain("&lt;input type=&quot;checkbox&quot;");
  expect(preview.html).not.toMatch(/tel:|example\.invalid|file:|ReactNativeWebView/);
});

it("grants only the reader's fixed controls to supported JSX", async () => {
  const preview = openFrame(
    "react",
    `
    export default function Counter() {
      const [count, setCount] = useState(3);
      return <main><button onClick={() => setCount(n => n + 1)}>{count}</button>
        <script>run()</script></main>;
    }`,
  );
  expect(preview.javaScriptEnabled).toBe(true);
  expect(preview.html).toContain('sandbox="allow-scripts"');
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(artifactControls));
  const hash = btoa(String.fromCharCode(...new Uint8Array(digest)));
  expect(preview.html.split(`script-src 'sha256-${hash}'`)).toHaveLength(3);
  expect(preview.html.match(/&lt;script&gt;/g)).toHaveLength(1);
  expect(preview.html).toContain("data-op=&quot;+1&quot;");
  expect(preview.html).not.toMatch(/run\(\)|onClick|ReactNativeWebView/);
});

it("relays only the page's own frame to an app that keeps its answers", () => {
  const page = '<label><input type="checkbox"> Pack</label><p data-answer>Yes</p>';
  const preview = prepareArtifactPreview("html", page, { "pick:Pack": "true" });
  if (typeof preview === "string") throw new Error(preview);
  expect(preview).toMatchObject({ javaScriptEnabled: true, remembers: true, answer: true });
  expect(preview.html.match(/<script/g)).toHaveLength(1);
  expect(preview.html).toContain('event.source === document.querySelector("iframe").contentWindow');
  expect(preview.html.match(/script-src '[^']+' '[^']+'/g)).toHaveLength(1);
  expect(readArtifactPagePost('{"t":"matter:page","v":{"pick:Pack":"true"},"a":"Yes"}')).toEqual({
    values: { "pick:Pack": "true" },
    answer: "Yes",
  });
  expect(readArtifactPagePost('{"t":"matter:page","v":{},"send":true}')).toBeNull();
  expect(readArtifactPagePost("{")).toBeNull();
});

it("falls back to source for unsupported apps and script-only pages", () => {
  expect(prepareArtifactPreview("react", "export default () => <p>{run()}</p>")).toBe(
    "unsupported",
  );
  expect(prepareArtifactPreview("html", "<div></div><script>run()</script>")).toBe("unsupported");
});

it("allows only the inline host and its srcdoc through the navigation callback", () => {
  expect(allowArtifactDocument({ url: "about:blank" })).toBe(true);
  expect(allowArtifactDocument({ url: "about:srcdoc" })).toBe(true);
  for (const url of [
    "about:blank#x",
    "https://example.invalid",
    "file:///local",
    "data:text/html,x",
    "t3code://chat",
    "tel:5555555",
    "javascript:run()",
  ]) {
    expect(allowArtifactDocument({ url })).toBe(false);
  }
});

it("validates interactive UI specs for native rendering and rejects unsafe links", () => {
  const valid = prepareUiArtifactPreview(
    JSON.stringify({
      root: "page",
      state: { query: "" },
      elements: {
        page: { type: "Page", props: { title: "Budget" }, children: ["metric"] },
        metric: { type: "Metric", props: { label: "Spend", value: "$1,240" }, children: [] },
      },
    }),
  );
  expect(valid.ok).toBe(true);

  const unsafe = prepareUiArtifactPreview(
    JSON.stringify({
      root: "link",
      elements: {
        link: { type: "Link", props: { label: "Bad", href: "javascript:alert(1)" }, children: [] },
      },
    }),
  );
  expect(unsafe.ok).toBe(false);
});
