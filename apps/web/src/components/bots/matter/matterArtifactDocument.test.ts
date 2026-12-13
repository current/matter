import { expect, it } from "vite-plus/test";
import { buildArtifactDocument } from "./matterArtifactDocument";
import { artifactControls } from "@t3tools/shared/matterArtifactJsx";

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
  expect(buildArtifactDocument("react", "<main><h1>Sales</h1><LineChart /></main>")).toBeNull();
  expect(
    buildArtifactDocument(
      "html",
      '<style>body {margin:0}</style><div id="root"></div><script>run()</script>',
    ),
  ).toBeNull();
});

it("renders a local series and range control while keeping row values inert", () => {
  const page = buildArtifactDocument(
    "react",
    `
    const data = [{label:'Mon', amount:32}, {label:'<img onerror="run()">', amount:58}];
    export default function Report() {
      const [target, setTarget] = React.useState(60);
      const [period, setPeriod] = useState('Week');
      return <main>
        {['Week','Month'].map(p => <button key={p} aria-pressed={period === p} onClick={() => setPeriod(p)}>{p}</button>)}
        <input type="range" value={target} onChange={e => setTarget(Number(e.target.value))} />
        <output>{target}</output>
        <svg viewBox="0 0 80 120">
          {data.map((row, i) => (
            <g key={i}>
              <rect x={i * 40} y={100 - row.amount} width={30} height={row.amount} strokeWidth={2} />
              <text x={i * 40} y={118} fontSize={12}>{row.label}</text>
            </g>
          ))}
        </svg>
      </main>;
    }`,
  )!;
  expect(page.sandbox).toBe("allow-scripts");
  expect(page.srcDoc).toContain('data-input="target"');
  expect(page.srcDoc).toContain('data-op="=Month"');
  expect(page.srcDoc).toContain('aria-pressed="true"');
  expect(page.srcDoc).toContain('<rect x="40" y="42" width="30" height="58" stroke-width="2">');
  expect(page.srcDoc).toContain('<text x="0" y="118" font-size="12">Mon</text>');
  expect(page.srcDoc).not.toMatch(/<img|onChange|setTarget|\.map\(/);
});

it("rejects executable data and limits repeated JSX before building a DOM", () => {
  expect(
    buildArtifactDocument(
      "react",
      `const data = [run()]; export default () => <div>{data.map(v => <p>{v}</p>)}</div>`,
    ),
  ).toBeNull();
  const data = JSON.stringify(Array.from({ length: 256 }, (_, i) => i));
  expect(
    buildArtifactDocument(
      "react",
      `<main>{${data}.map(v => <div>${"a".repeat(2200)}{v}</div>)}</main>`,
    ),
  ).toBeNull();
});
