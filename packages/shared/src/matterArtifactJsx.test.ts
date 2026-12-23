import { expect, it } from "vite-plus/test";
import { buildArtifactDocument, buildReaderArtifactDocument } from "./matterArtifactDocument.ts";
import { artifactControls, artifactJsx } from "./matterArtifactJsx.ts";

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
      expect(srcDoc).toContain("; img-src data:; script-src");
    }
  }
});
