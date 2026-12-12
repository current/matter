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

it("prints only authored text and formatting, with no active markup or resource references", () => {
  const page = artifactPrintPage('</title><iframe src="x">', markdown);
  const tags = new Set<string>();
  function visit(node: DefaultTreeAdapterTypes.Node) {
    if (tree.isElementNode(node)) {
      tags.add(node.tagName);
      expect(node.attrs.map((attr) => attr.name)).not.toContain("src");
    }
    if ("childNodes" in node) node.childNodes.forEach(visit);
  }
  visit(parse(page));
  expect([...tags]).toEqual(
    expect.arrayContaining(["h1", "strong", "em", "ol", "ul", "pre", "table", "thead", "th", "td"]),
  );
  expect([...tags].filter((tag) => ["iframe", "img", "script", "a", "link"].includes(tag))).toEqual(
    [],
  );
  expect(page).not.toContain("example.invalid");
  expect(page).toContain("Résumé &amp; café 👩🏽‍💻");
  expect(page).toContain("default-src 'none'");
});
