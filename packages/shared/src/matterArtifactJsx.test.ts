import { expect, it } from "vite-plus/test";
import { buildArtifactDocument, buildReaderArtifactDocument } from "./matterArtifactDocument.ts";
import { artifactControls, artifactJsx } from "./matterArtifactJsx.ts";
import { readArtifactPageMessage } from "./matterArtifactPage.ts";

const report = `
  const staff = [{name:'Ada',team:'Design'}, {name:'<i title="{run()}">$&</i>',team:'Ops'}];
  export default function Team() {
    const [q, setQ] = React.useState('');
    const shown = staff.filter(person =>
      person.name.toLowerCase().includes(q.toLowerCase()) ||
      person.team.toLowerCase().includes(q.toLowerCase())
    );
    return <main>
      <input value={q} onChange={e => setQ(e.target.value)} />
      <p>{shown.length} of {staff.length}</p>
      <table><tbody>{shown.map(r => <tr key={r.name}><td>{r.name}</td></tr>)}</tbody></table>
      <ul>{shown.map(r => <li key={r.name}>{r.team}</li>)}</ul>
    </main>;
  }`;

it("binds local search to inert row data and counts a repeated result set only once", () => {
  expect(artifactJsx(report)?.markup).toContain(
    'data-field0="&lt;i title=&quot;{run()}&quot;&gt;$&amp;&lt;/i&gt;"',
  );
  for (const build of [buildArtifactDocument, buildReaderArtifactDocument]) {
    const page = build("react", report)!;
    expect(page.sandbox).toBe("allow-scripts");
    expect(page.srcDoc).toContain(`>${artifactControls}</script>`);
    expect(page.srcDoc).toContain('data-input="q"');
    expect(page.srcDoc).toContain('data-matter-count="shown">0</span> of 2');
    expect(page.srcDoc.match(/data-results="shown"/g)).toHaveLength(2);
    expect(page.srcDoc.match(/data-matter-filter="q"/g)).toHaveLength(4);
    expect(page.srcDoc).toContain('data-field0="ada" data-field1="design"');
    expect(page.srcDoc).toContain('<td>&lt;i title="{run()}"&gt;$&amp;&lt;/i&gt;</td>');
    expect(page.srcDoc).not.toMatch(/\.filter\(|setQ|onChange/);
  }
});

function list(predicate: string, data = "[{name:'Atlas',stage:'Open'}]") {
  return artifactJsx(`
    const items = ${data};
    export default function Board() {
      const [stage, setStage] = useState("Open");
      return <ul>{items.filter(${predicate}).map(row => <li>{row.name}</li>)}</ul>;
    }`);
}

it("accepts only supported string comparisons against local fields and state", () => {
  expect(list('(item) => stage === "All" || item.stage === stage')?.markup).toContain(
    'data-start="Open" data-all="All" data-field0="Open"',
  );
  expect(list("item => item.name.includes(stage)")?.markup).toContain('data-field0="Atlas"');
  for (const predicate of [
    "item => item.name.includes(getQuery())",
    "item => item.name.includes(missing)",
    "item => other.name.includes(stage)",
    "item => item.constructor.includes(stage)",
    "item => item.name.includes(stage) || run()",
    "item => item.stage === stage && extra(item)",
  ]) {
    expect(list(predicate)).toBeNull();
  }
  expect(artifactJsx(report.replace("q.toLowerCase()", "run()"))).toBeNull();
});

it("charges escaped search fields to the same expansion budget as displayed text", () => {
  const data = JSON.stringify(
    Array.from({ length: 128 }, () => ({ name: "A", stage: "&".repeat(900) })),
  );
  expect(list("item => item.name.includes(stage)", data)).not.toBeNull();
  expect(list("item => item.stage.includes(stage)", data)).toBeNull();
});

const dot = "data:image/webp;base64,UklGRhoAAABXRUJQ";

it("shows only pictures inside the page, in the app and on a shared link", () => {
  const page = `<main><h1>Trip</h1><img src="${dot}" alt="Map"><img src="${dot}">
    <img alt="Remote" src="https://example.invalid/x.png" srcset="https://example.invalid 2x">
    <img alt="Script" src="javascript:run()">
    <img alt="Vector" src="data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9InJ1bigpIi8+">
    <img alt="Page" src="data:text/html;base64,PHA+"></main>`;
  for (const build of [buildArtifactDocument, buildReaderArtifactDocument]) {
    for (const kind of ["html", "react"] as const) {
      const { srcDoc } = build(kind, kind === "html" ? page : page.replaceAll('">', '" />'))!;
      expect(srcDoc.split(`src="${dot}"`)).toHaveLength(3);
      expect(srcDoc.match(/\ssrc="/g)).toHaveLength(2);
      expect(srcDoc).not.toMatch(/srcset|example\.invalid|javascript:|svg\+xml|text\/html/);
      expect(srcDoc).toContain("; img-src data:; media-src data:; script-src");
    }
  }
});

it("plays inline sound and video with controls, and says so in words when it can't", () => {
  const sound = "data:audio/mpeg;base64," + "A".repeat(2000);
  const video = "data:video/mp4;base64,AAAA";
  const page = `<h1>Voices</h1><audio autoplay loop onplay="run()" src="${sound}"></audio>
    <audio><source src="https://example.com/a.mp3"><source src="data:audio/ogg;base64,AAAA"></audio>
    <video autoplay poster="https://example.com/p.png" src="${video}"></video>`;
  const refused = [
    "https://example.com/a.mp3",
    "javascript:run()",
    "blob:https://example.com/1",
    "data:text/html;base64,AAAA",
    "data:audio/mpeg,run()",
    "data:image/svg+xml;base64,AAAA",
    "matter-media-0;",
  ];
  for (const build of [buildArtifactDocument, buildReaderArtifactDocument]) {
    for (const [kind, source] of [
      ["html", page],
      ["react", `export default () => <main>${page.replace("></audio>", " />")}<p>End</p></main>`],
    ] as const) {
      const { srcDoc, sandbox } = build(kind, source)!;
      expect(sandbox).toBe("allow-scripts");
      expect(srcDoc).toContain("media-src data:;");
      expect(srcDoc).toContain(`<audio controls="" src="${sound}"></audio>`);
      expect(srcDoc).toContain('<audio controls="" src="data:audio/ogg;base64,AAAA"></audio>');
      expect(srcDoc).toContain(`<video controls="" src="${video}"></video>`);
      expect(srcDoc).not.toMatch(/autoplay|loop|onplay|poster|example\.com/);
      if (kind === "react") expect(srcDoc).toContain("</video><p>End</p>");
    }
    for (const src of refused) {
      const { srcDoc, sandbox } = build("html", `<audio controls src="${src}"></audio>`)!;
      expect(srcDoc).toContain("<p>This sound can’t be played here.</p>");
      expect(srcDoc).not.toContain(src);
      expect(sandbox).toBe("");
    }
    const row = (length: number) => `export default () =>
      <ul>{[${"1,".repeat(100)}].map(n => <li><img src="data:image/png;base64,${"A".repeat(length)}" /></li>)}</ul>`;
    expect(build("react", row(2_000))?.srcDoc.match(/<img src="data:/g)).toHaveLength(100);
    expect(build("react", row(200_000))).toBeNull();
  }
});

it("watches fields and one answer block only for an app that asked, with saved values as inert data", () => {
  const page = `<h1>Trip</h1><input name="q"><p data-answer onclick="run()">Yes</p><p data-answer>No</p>`;
  const values = { "text:q": "</script><script>run()</script>" };
  const watched = buildArtifactDocument("html", page, { values })!;
  expect(watched).toMatchObject({ sandbox: "allow-scripts", remembers: true, answer: true });
  expect(watched.srcDoc.match(/<p data-answer="">/g)).toHaveLength(1);
  expect(watched.srcDoc).toContain(
    '{"text:q":"\\u003c/script>\\u003cscript>run()\\u003c/script>"}',
  );
  expect(watched.srcDoc).not.toMatch(/<script>run|onclick/);
  expect(buildArtifactDocument("html", page)).toMatchObject({ sandbox: "", answer: false });
  expect(buildReaderArtifactDocument("html", page, { page: {} })).toMatchObject({
    remembers: false,
    answer: true,
  });
  expect(buildReaderArtifactDocument("html", "<input>", { page: {} })?.sandbox).toBe("");
});

it("takes only small, plain messages from a page", () => {
  const read = (more: object) => readArtifactPageMessage({ t: "matter:page", v: {}, ...more });
  expect(read({ v: { "pick:Pack": "true" }, a: "[x] Pack\u202e\u0000\u{e0041}\n" })).toEqual({
    values: { "pick:Pack": "true" },
    answer: "[x] Pack\n",
  });
  for (const forged of [
    null,
    "matter:page",
    { t: "matter:s", v: {} },
    { t: "matter:page", v: [] },
    { t: "matter:page", v: { a: 1 } },
    { t: "matter:page", v: { a: { b: "c" } } },
    { t: "matter:page", v: {}, a: 1 },
    { t: "matter:page", v: {}, send: true },
    { t: "matter:page", v: {}, a: "a".repeat(30_001) },
    { t: "matter:page", v: { a: "a".repeat(8_193) } },
    { t: "matter:page", v: { ["a".repeat(201)]: "a" } },
    { t: "matter:page", v: Object.fromEntries(Array.from({ length: 513 }, (_, i) => [i, ""])) },
    {
      t: "matter:page",
      v: Object.fromEntries(Array.from({ length: 9 }, (_, i) => [i, "a".repeat(8_000)])),
    },
  ])
    expect(readArtifactPageMessage(forged)).toBeNull();
});
