import { expect, it } from "vite-plus/test";
import {
  appendTable,
  editCell,
  pasteTable,
  readTableDocument,
  resizeTable,
  tableCsv,
  updateTable,
} from "./matterArtifactTable.logic";

it("keeps the other table, prose, code and line endings intact across successive edits", () => {
  const first = "Name | Count\r\n:--- | ---:\r\nA\\|B | 4";
  const second = "| x | y |\r\n| - | - |\r\n| a | `&#38;` |";
  const source =
    "\uFEFF# Inventory\r\n\r\n~~~md\r\n" +
    first +
    "\r\n~~~\r\n\r\n" +
    first +
    "\r\nNotes in **bold**\r\n\r\n" +
    second +
    "\r\n\r\n[End](#inventory)\r\n";
  const original = readTableDocument(source);
  expect(original.tables).toHaveLength(2);
  expect(original.tables[0]!.rows[1]!.cells).toEqual(["A|B", "4"]);
  const longer = updateTable(original, 0, editCell(original.tables[0]!, 1, 1, "12345"));
  const final = updateTable(longer, 1, editCell(longer.tables[1]!, 1, 0, "C|D"));
  expect(final.content).toBe(
    source
      .replace("A\\|B | 4\r\nNotes", "| A\\|B | 12345 |\r\nNotes")
      .replace("| a | `&#38;` |", "| C\\|D | `&#38;` |"),
  );
  expect(readTableDocument(final.content)).toEqual(final);
});

it("round trips punctuation, Markdown, escaped pipes, edge spaces and literal entities", () => {
  const doc = appendTable("Keep this.\n")!;
  const values = [" **a** \\|b | c ", "&#32; &#38; <tag> & `x|y`", "C:\\Work\\資料\\"];
  const table = values.reduce((next, value, i) => editCell(next, 1, i, value), doc.tables[0]!);
  const updated = updateTable(doc, 0, table);
  expect(updated.content.startsWith("Keep this.\n\n")).toBe(true);
  expect(readTableDocument(updated.content).tables[0]!.rows[1]!.cells).toEqual(values);
});

it("refuses ambiguous tables and never appends into an open code fence", () => {
  const source = [
    "| Key | Value |\n| --- | --- |\n| a | b | extra |",
    "| Key | Value |\n| --- |\n| a |",
    "> Key | Value\n> --- | ---\n> a | b",
    "| Key | Value |\n| --- | --- |\n| `x|y` | b |",
  ].join("\n\n");
  expect(readTableDocument(source)).toMatchObject({ tables: [], unsupported: true });
  expect(appendTable("~~~md\n" + source)).toBeNull();
});

it("keeps alignment paired with columns and supports a header-only single column", () => {
  const doc = readTableDocument("Name | Qty\n:--- | ---:\nTea | 6\n");
  const table = resizeTable(resizeTable(doc.tables[0]!, "row", 1), "column", 0);
  const single = updateTable(doc, 0, table);
  expect(readTableDocument(single.content)).toEqual(single);
  expect(single.content).toBe("| Qty |\n| ---: |\n");
  const larger = resizeTable(resizeTable(table, "row"), "column");
  expect(larger.rows.map((row) => row.cells)).toEqual([
    ["Qty", ""],
    ["", ""],
  ]);
  expect(larger.divider.cells).toEqual(["---:", "---"]);
});

it("expands pasted TSV atomically without losing existing values or accepting broken quotes", () => {
  const doc = appendTable("")!;
  const table = editCell(doc.tables[0]!, 2, 1, "keep");
  expect(pasteTable(table, 1, 0, "a\tb\nc\td")).toBe("occupied");
  expect(pasteTable(table, 0, 0, "one\ttwo\nthree")).toBe("invalid");
  expect(pasteTable(table, 0, 0, '"a\nb"\tc')).toBe("invalid");
  expect(pasteTable(table, 0, 0, "x\t".repeat(5000))).toBe("large");
  expect(table.rows[1]!.cells).toEqual(["", "", ""]);
  const pasted = pasteTable(table, 3, 2, 'a|b\t"Say ""hi"""\r\n1\t\r\n');
  if (typeof pasted === "string") throw new Error(pasted);
  expect(pasted.rows.slice(3).map((row) => row.cells)).toEqual([
    ["", "", "a|b", 'Say "hi"'],
    ["", "", "1", ""],
  ]);
  expect(pasted.rows[2]!.cells[1]).toBe("keep");
  const result = updateTable(doc, 0, pasted);
  expect(readTableDocument(result.content)).toEqual(result);
});

it("quotes CSV fields and forces formula-like headers and values to text without changing Markdown", () => {
  const source =
    '| =SUM(A2:A3) | Name |\n|---|---|\n| +1 | a, "b" |\n| -2 | @cmd |\n| \u200b=1 | a\\|b |';
  const doc = readTableDocument(source);
  expect(tableCsv(doc.tables[0]!)).toBe(
    '"\'=SUM(A2:A3)","Name"\r\n"\'+1","a, ""b"""\r\n"\'-2","\'@cmd"\r\n"\'\u200b=1","a|b"\r\n',
  );
  expect(doc.content).toBe(source);
});
