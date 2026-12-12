import { editCell, readTableDocument } from "@t3tools/shared/matterArtifactTable";
import { expect, it } from "vite-plus/test";

import { exceedsArtifactLimit, tableAttachment } from "./BotArtifactTable.logic";

it("exports the selected revision or draft with an Excel-safe UTF-8 CSV payload", () => {
  const source = "| Other |\n| --- |\n\n| ＝1 | Note |\n| --- | --- |\n| \u200b+2 | café |";
  const doc = readTableDocument(source);
  const table = doc.tables[1]!;
  const saved = tableAttachment("../Stock.md", 3, table, 2);
  expect(saved.attachment).toEqual({ name: "Stock v3 - 2.csv", mimeType: "text/csv" });
  expect(saved.bytes).toEqual(
    new TextEncoder().encode(`\uFEFF"'＝1","Note"\r\n"'\u200b+2","café"\r\n`),
  );
  const draft = tableAttachment("Stock", null, editCell(table, 1, 1, '="x,y"'), 2);
  expect(draft.attachment.name).toBe("Stock draft - 2.csv");
  expect(new TextDecoder().decode(draft.bytes)).toContain(`"'=""x,y"""\r\n`);
  expect(table.rows[1]!.cells[1]).toBe("café");
});

it("counts UTF-8 bytes for table edits at the document limit", () => {
  const content = "🍏".repeat(65536);
  expect(exceedsArtifactLimit(content)).toBe(false);
  expect(exceedsArtifactLimit(content + "a")).toBe(true);
});
