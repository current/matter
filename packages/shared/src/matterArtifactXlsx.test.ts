import { strFromU8, unzipSync } from "fflate";
import { expect, it } from "vite-plus/test";
import { MAX_TABLE_CELLS, editCell, readTableDocument } from "./matterArtifactTable.ts";
import { artifactXlsxBytes } from "./matterArtifactXlsx.ts";

function example() {
  const source = [
    "| =1+1 | ID | Note |",
    "| --- | --- | --- |",
    "| +123 | 00042 | &#32;東京\\|🍵 & Co.&#32; |",
    "| -2 | @SUM(A1) | |",
    '| =HYPERLINK("https://example.org") | </t></is><f>1</f> | _x000D_ |',
  ].join("\n");
  return readTableDocument(source).tables[0]!;
}

it("writes only literal cells, including headers, untrusted markup and trailing blanks", () => {
  const table = editCell(example(), 2, 0, " \t-2\r\n");
  const zip = unzipSync(artifactXlsxBytes(table));
  expect(Object.keys(zip).sort()).toEqual([
    "[Content_Types].xml",
    "_rels/.rels",
    "xl/_rels/workbook.xml.rels",
    "xl/styles.xml",
    "xl/workbook.xml",
    "xl/worksheets/sheet1.xml",
  ]);
  for (const [path, bytes] of Object.entries(zip)) {
    if (path.endsWith(".rels")) expect(strFromU8(bytes)).not.toMatch(/TargetMode|hyperlink/);
  }
  const xml = strFromU8(zip["xl/worksheets/sheet1.xml"]!);
  expect(xml).not.toMatch(/<f\b|<hyperlink/);
  expect(xml).toContain('state="frozen"');
  expect(
    [
      ...xml.matchAll(/<c r="(\w+)"[^>]* t="inlineStr"><is><t xml:space="preserve">([^<]*)<\/t>/g),
    ].map((match) => match.slice(1)),
  ).toEqual([
    ["A1", "=1+1"],
    ["B1", "ID"],
    ["C1", "Note"],
    ["A2", "+123"],
    ["B2", "00042"],
    ["C2", " 東京|🍵 &amp; Co. "],
    ["A3", " \t-2&#13;\n"],
    ["B3", "@SUM(A1)"],
    ["C3", ""],
    ["A4", '=HYPERLINK("https://example.org")'],
    ["B4", "&lt;/t&gt;&lt;/is&gt;&lt;f&gt;1&lt;/f&gt;"],
    ["C4", "_x005F_x000D_"],
  ]);
});

it("refuses malformed or oversized tables instead of exporting partial data", () => {
  const table = example();
  for (const value of ["\0", "\ud800", "a".repeat(32768), "\n".repeat(254)]) {
    expect(() => artifactXlsxBytes(editCell(table, 1, 0, value))).toThrow();
  }
  const row = table.rows[0]!;
  expect(() => artifactXlsxBytes({ ...table, rows: [{ ...row, cells: ["one"] }] })).toThrow();
  expect(() => artifactXlsxBytes({ ...table, rows: Array(MAX_TABLE_CELLS).fill(row) })).toThrow();
  const large = { ...row, cells: Array<string>(3).fill("a".repeat(32767)) };
  expect(() => artifactXlsxBytes({ ...table, rows: [large, large, large] })).toThrow();
});
