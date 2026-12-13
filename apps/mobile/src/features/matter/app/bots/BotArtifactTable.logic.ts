import { tableCsv, type ArtifactTable } from "@t3tools/shared/matterArtifactTable";

import { artifactFile } from "../api/artifactSharing";

const MAX_BYTES = 256 * 1024;

export function exceedsArtifactLimit(content: string) {
  return content.length * 3 > MAX_BYTES && new TextEncoder().encode(content).length > MAX_BYTES;
}

export type TableFormat = "csv" | "xlsx";

export async function tableAttachment(
  title: string,
  version: number | null,
  table: ArtifactTable,
  number: number,
  format: TableFormat,
) {
  const file = artifactFile({
    kind: "doc",
    title: title.replace(/\.(xlsx|csv)$/i, ""),
    version: version ?? 0,
  });
  const stem =
    version === null ? file.name.replace(/ v0\.md$/, " draft") : file.name.replace(/\.md$/, "");
  const name = `${stem} - ${number}.${format}`;
  if (format === "xlsx") {
    const { artifactXlsxBytes, XLSX_MIME } = await import("@t3tools/shared/matterArtifactXlsx");
    return { attachment: { name, mimeType: XLSX_MIME }, bytes: artifactXlsxBytes(table) };
  }
  return {
    attachment: { name, mimeType: "text/csv" },
    // Excel relies on a BOM to recognize UTF-8 when opening a CSV file directly.
    bytes: new TextEncoder().encode("\uFEFF" + tableCsv(table)),
  };
}
