import { tableCsv, type ArtifactTable } from "@t3tools/shared/matterArtifactTable";

import { artifactFile } from "../api/artifactSharing";

const MAX_BYTES = 256 * 1024;

export function exceedsArtifactLimit(content: string) {
  return content.length * 3 > MAX_BYTES && new TextEncoder().encode(content).length > MAX_BYTES;
}

export function tableAttachment(
  title: string,
  version: number | null,
  table: ArtifactTable,
  number: number,
) {
  const file = artifactFile({ kind: "doc", title, version: version ?? 0 });
  const stem =
    version === null ? file.name.replace(/ v0\.md$/, " draft") : file.name.replace(/\.md$/, "");
  return {
    attachment: { name: `${stem} - ${number}.csv`, mimeType: "text/csv" },
    // Excel relies on a BOM to recognize UTF-8 when opening a CSV file directly.
    bytes: new TextEncoder().encode("\uFEFF" + tableCsv(table)),
  };
}
