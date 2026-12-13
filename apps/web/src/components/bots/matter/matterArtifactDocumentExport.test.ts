import JSZip from "jszip";
import { parse, defaultTreeAdapter as tree, type DefaultTreeAdapterTypes } from "parse5";
import { SaxesParser } from "saxes";
import { expect, it } from "vite-plus/test";
import { artifactDocx } from "./matterArtifactDocx";
import { artifactPrintPage } from "./matterArtifactPrint";

const markdown = [
  "# Résumé & café 👩🏽‍💻",
  "A **bold** and *italic* [label](https://example.invalid/link) ![diagram](https://example.invalid/img).",
  "3. Third\n   - Nested\n4. Fourth",
  "~~~js\n  let a = 1 < 2;\n\treturn a;\n~~~",
  "| City | Price |\n| --- | ---: |\n| Montréal | `$5` |",
  '<script>throw 123</script><img src="x">',
  "before\u0001after",
].join("\n\n");

it("opens a self-contained DOCX with valid XML, native lists, styled paragraphs and table cells", async () => {
  const file = artifactDocx(markdown);
  expect(file.type).toBe("application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  const zip = await JSZip.loadAsync(await file.arrayBuffer(), { checkCRC32: true });
  const parts = new Map<string, string>();
  for (const [name, entry] of Object.entries(zip.files)) {
    const xml = await entry.async("string");
    new SaxesParser({ xmlns: true }).write(xml).close();
    expect(xml).not.toMatch(/example\.invalid|TargetMode="External"|<script|<img/);
    parts.set(name, xml);
  }
  expect(parts.get("[Content_Types].xml")).toContain("wordprocessingml.document.main+xml");
  expect(parts.get("_rels/.rels")).toContain('Target="word/document.xml"');
  expect(parts.get("word/_rels/document.xml.rels")).toContain('Target="numbering.xml"');
  expect(parts.get("word/numbering.xml")).toContain('<w:startOverride w:val="3"/>');
  expect(parts.get("word/styles.xml")).toContain('w:styleId="Heading1"');
  const body = parts.get("word/document.xml")!;
  expect(body).toContain('w:pStyle w:val="Heading1"');
  expect(body).toContain("Résumé &amp; café 👩🏽‍💻");
  expect(body).toContain("before�after");
  expect(body).toMatch(/<w:b\/>.*?bold.*?<w:i\/>.*?italic.*?label.*?diagram/);
  expect(body.match(/<w:numId w:val="\d+"\/>/g)).toEqual([
    '<w:numId w:val="1"/>',
    '<w:numId w:val="2"/>',
    '<w:numId w:val="1"/>',
  ]);
  expect(body).toMatch(/Courier New.*?  let a = 1 &lt; 2;.*?<w:br\/>.*?<w:tab\/>.*?return a;/);
  expect(body).toMatch(
    /<w:tblCellMar>.*?<w:left w:w="108".*?<w:right w:w="108".*?<\/w:tblCellMar>/s,
  );
  expect(body).toMatch(/<w:tbl>.*?<w:tc>.*?Montréal.*?\$5.*?<\/w:tbl>/s);
});

function inspectPrintPage(page: string) {
  const tags = new Set<string>();
  const errors: string[] = [];
  let text = "";
  function visit(node: DefaultTreeAdapterTypes.Node) {
    if (tree.isElementNode(node)) {
      tags.add(node.tagName);
      for (const attr of node.attrs) {
        expect(["charset", "http-equiv", "content", "start", "class"]).toContain(attr.name);
      }
    }
    if (tree.isTextNode(node)) text += node.value;
    if ("childNodes" in node) node.childNodes.forEach(visit);
  }
  visit(parse(page, { onParseError: (error) => errors.push(error.code) }));
  expect(errors).toEqual([]);
  expect(
    [...tags].filter((tag) =>
      ["iframe", "img", "script", "a", "link", "base", "object"].includes(tag),
    ),
  ).toEqual([]);
  return { tags, text };
}

it("prints only authored text and formatting, with no active markup or resource references", () => {
  const page = artifactPrintPage('</title><iframe src="x">', markdown);
  const { tags } = inspectPrintPage(page);
  expect([...tags]).toEqual(
    expect.arrayContaining(["h1", "strong", "em", "ol", "ul", "pre", "table", "thead", "th", "td"]),
  );
  expect(page).not.toContain("example.invalid");
  expect(page).toContain("Résumé &amp; café 👩🏽‍💻");
  expect(page).toContain("default-src 'none'");
});

it("keeps PDF markup inert and preserves text across lists, code, math and multiple tables", () => {
  const source = [
    "# Café & чай",
    "3. Third\n   - [x] Done\n   - [ ] Next",
    "[label](https://example.invalid/link) ![diagram](file:///private/path)",
    "Inline $a < b$\n\n$$\nx^2 + y^2\n$$",
    "~~~js\n  a && b\n~~~",
    "| Item | Count |\n| :--- | ---: |\n| A\\|B | 10 |",
    "Between tables",
    "| City | Price |\n| :---: | --- |\n| Montréal | `$5` |",
    '</style><img src="x"><script>throw 1</script>',
  ].join("\n\n");
  const page = artifactPrintPage("</title><iframe>", source, { pdf: true });
  const { text } = inspectPrintPage(page);
  expect(page).toContain("default-src 'none'; style-src 'unsafe-inline'");
  expect(page).not.toMatch(/example\.invalid|file:\/\/|@font-face|url\(/);
  expect(text).toContain('</style><img src="x"><script>throw 1</script>');
  expect(page).toContain("<h1>Café &amp; чай</h1>");
  expect(page).toContain('<ol start="3">');
  expect(page).toContain("[x] <p>Done</p>");
  expect(page).toContain("[ ] <p>Next</p>");
  expect(page).toContain("label diagram");
  expect(page).toContain("<code>a &lt; b</code>");
  expect(page).toContain("<pre><code>x^2 + y^2</code></pre>");
  expect(page).toContain("<pre><code>  a &amp;&amp; b</code></pre>");
  expect(page.match(/<thead>/g)).toHaveLength(2);
  expect(page).toContain("display: table-header-group");
  expect(page).toContain('<td class="left">A|B</td><td class="right">10</td>');
  expect(page).toContain("</table><p>Between tables</p><table>");
  expect(page).toContain('<td class="center">Montréal</td><td><code>$5</code></td>');
});

it("reflows wide or tall PDF records without losing values or expanding web Print", () => {
  const wide =
    "| A | B | C | D | E | F | G |\n|---|---|---|---|---|---|---|\n|1|2|3|4|5|6|7|\n|8|9|10|11|12|13|14|";
  const long = "value".repeat(400);
  const source = wide + "\n\n| Note |\n| --- |\n| " + long + " |";
  const page = artifactPrintPage("Report", source, { pdf: true });
  expect(page.match(/<dl>/g)).toHaveLength(3);
  expect(page.match(/<dd>\d+<\/dd>/g)).toEqual(
    Array.from({ length: 14 }, (_, i) => `<dd>${i + 1}</dd>`),
  );
  expect(page).toContain("<dt>7. G</dt><dd>14</dd>");
  expect(page).toContain(`<dt>1. Note</dt><dd>${long}</dd>`);
  expect(artifactPrintPage("Report", source).match(/<table>/g)).toHaveLength(2);
});

it("refuses unsupported and excessive PDF input instead of truncating it", () => {
  const pdf = (content: string) => artifactPrintPage("Report", content, { pdf: true });
  expect(() => pdf("| A | B |\n| --- | --- |\n| 1 | 2 | 3 |")).toThrow(/width/);
  expect(() => pdf("| A | B |\n| --- | --- |\n| 1 |")).toThrow(/width/);
  expect(() => pdf("A|".repeat(33) + "\n" + "---|".repeat(33))).toThrow(/width/);
  expect(() => pdf("> ".repeat(20) + "Too deep")).toThrow(/complex/);
  expect(() => pdf("x".repeat(256 * 1024 + 1))).toThrow(/long/);
  expect(() => pdf("bad\u0001text")).toThrow(/characters/);
  expect(() => pdf("![](file:///private/path)")).toThrow(/size/);
  expect(() => pdf(("x&#10;".repeat(1800) + "\n").repeat(3))).toThrow(/size/);
  const table = "A|B\n---|---\n" + "1|2\n".repeat(1250);
  expect(() => pdf(table + "\n" + table)).toThrow(/cells/);
  expect(() => pdf("A".repeat(2000) + "|B\n---|---\n" + "1|2\n".repeat(70))).toThrow(/labels/);
});
