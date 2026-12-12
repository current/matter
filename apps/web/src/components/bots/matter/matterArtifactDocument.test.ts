import { expect, it } from "vite-plus/test";
import { buildArtifactDocument } from "./matterArtifactDocument";
import { artifactControls } from "./matterArtifactJsx";

it("preserves native controls without granting navigation, scripts or external loads", () => {
  const page = buildArtifactDocument(
    "html",
    `
    <!doctype html><head>
      <meta http-equiv="refresh" content="0;url=https://example.invalid">
      <base href="https://example.invalid">
      <link rel="preconnect" href="https://example.invalid">
      <style>summary { color: green }</style>
    </head><body onload="doSomething()">
      <script>doSomething()</script>
      <iframe srcdoc="other content"></iframe>
      <a href="https://example.invalid">link</a>
      <img src="https://example.invalid" srcset="https://example.invalid 2x">
      <form action="https://example.invalid"><input type="checkbox" checked><input type="password"></form>
      <details><summary>Check</summary>Ready</details>
      <svg><foreignObject><a href="https://example.invalid">other content</a></foreignObject></svg>
    </body>`,
  )!;
  expect(page.sandbox).toBe("");
  expect(page.srcDoc).toContain("default-src 'none'");
  expect(page.srcDoc).toContain("form-action 'none'");
  expect(page.srcDoc).toContain("script-src 'none'");
  expect(page.srcDoc).not.toMatch(/example\.invalid|refresh|doSomething|other content|<script/i);
  expect(page.srcDoc).toContain("<style>summary { color: green }</style>");
  expect(page.srcDoc).toContain('<form><input type="checkbox" checked=""></form>');
  expect(page.srcDoc).toContain("<details><summary>Check</summary>Ready</details>");
});

it("authorizes only the fixed local controls with a fresh script nonce per preview", () => {
  const counter = `
    import { useState } from "react";
    export default function Counter() {
      const [count, setCount] = useState(3);
      return <main className="card">
        <button onClick={() => setCount(n => n + 1)}>Count {count}</button>
        <script>doSomething()</script><img onError="doSomething()" />
      </main>;
    }`;
  const page = buildArtifactDocument("react", counter)!;
  expect(page.sandbox).toBe("allow-scripts");
  const nonce = /script-src 'nonce-([^']+)'/.exec(page.srcDoc)![1]!;
  expect(page.srcDoc).toContain(`<script nonce="${nonce}">${artifactControls}</script>`);
  expect(page.srcDoc.match(/<script/g)).toHaveLength(1);
  expect(page.srcDoc).not.toMatch(/doSomething|setCount|onClick|onError/i);
  expect(page.srcDoc).toContain('data-op="+1"');
  expect(page.srcDoc).toContain('data-read="count"');
  expect(buildArtifactDocument("react", counter)!.srcDoc).not.toContain(nonce);
});

it("fails closed on unsupported JSX instead of passing expressions through to the browser", () => {
  expect(
    buildArtifactDocument(
      "react",
      "export default () => <button onClick={() => run()}>Run</button>",
    ),
  ).toBeNull();
  expect(buildArtifactDocument("react", "export default () => <p>{run()}</p>")).toBeNull();
  expect(buildArtifactDocument("html", '<div id="root"></div><script>run()</script>')).toBeNull();
});
