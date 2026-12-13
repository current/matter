import { editCell, readTableDocument } from "@t3tools/shared/matterArtifactTable";
import { expect, it } from "vite-plus/test";

import { exceedsArtifactLimit, tableAttachment } from "./BotArtifactTable.logic";

it("exports the selected revision or draft with an Excel-safe UTF-8 CSV payload", async () => {
  const source = "| Other |\n| --- |\n\n| ＝1 | Note |\n| --- | --- |\n| \u200b+2 | café |";
  const doc = readTableDocument(source);
  const table = doc.tables[1]!;
  const saved = await tableAttachment("../Stock.md", 3, table, 2, "csv");
  expect(saved.attachment).toEqual({ name: "Stock v3 - 2.csv", mimeType: "text/csv" });
  expect(saved.bytes).toEqual(
    new TextEncoder().encode(`\uFEFF"'＝1","Note"\r\n"'\u200b+2","café"\r\n`),
  );
  const draft = await tableAttachment("Stock", null, editCell(table, 1, 1, '="x,y"'), 2, "csv");
  expect(draft.attachment.name).toBe("Stock draft - 2.csv");
  expect(new TextDecoder().decode(draft.bytes)).toContain(`"'=""x,y"""\r\n`);
  expect(table.rows[1]!.cells[1]).toBe("café");
});

it("labels workbooks with the exact table and draft or revision", async () => {
  const table = readTableDocument("| Amount |\n| --- |\n| 002 |").tables[0]!;
  const saved = await tableAttachment("../Stock.xlsx", 3, table, 2, "xlsx");
  expect(saved.attachment).toEqual({
    name: "Stock v3 - 2.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  expect(saved.bytes.slice(0, 4)).toEqual(new Uint8Array([80, 75, 3, 4]));
  const draft = await tableAttachment("Stock", null, table, 2, "xlsx");
  expect(draft.attachment.name).toBe("Stock draft - 2.xlsx");
});

it("counts UTF-8 bytes for table edits at the document limit", () => {
  const content = "🍏".repeat(65536);
  expect(exceedsArtifactLimit(content)).toBe(false);
  expect(exceedsArtifactLimit(content + "a")).toBe(true);
});
