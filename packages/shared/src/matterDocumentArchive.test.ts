import { unzipSync } from "fflate";
import { expect, it } from "vite-plus/test";
import { formatBytes } from "./formatBytes.ts";
import {
  DOCUMENT_ARCHIVE_MAX_BYTES,
  DOCUMENT_ARCHIVE_MIME,
  documentArchiveBytes,
  documentArchiveSelection,
  documentArchiveSize,
  readDocumentArchiveResponse,
} from "./matterDocumentArchive.ts";

function entry(name: string, bytes = 1) {
  return { name, bytes, revision: "2".repeat(64), updatedAt: "2026-01-01T12:00:00.000Z" };
}

it("blocks ambiguous portable names and identifies a size just past the displayed limit", () => {
  for (const name of [
    "CON.md",
    "lpt１.docx",
    "first?.csv",
    "A／B.pdf",
    "budget：2026.csv",
    "x".repeat(157) + ".csv",
  ]) {
    expect(documentArchiveSelection([entry(name)]).valid).toBe(false);
  }
  const files = [entry("Café.md"), entry("CAFE\u0301.md")];
  expect(documentArchiveSelection(files).valid).toBe(false);
  const limit = DOCUMENT_ARCHIVE_MAX_BYTES;
  const full = Array.from({ length: 4 }, (_, i) => entry(i + ".txt", limit / 4));
  expect(documentArchiveSelection(full).valid).toBe(true);
  expect(documentArchiveSelection([...full, entry("extra.txt")]).valid).toBe(false);
  expect(documentArchiveSize(limit + 1, formatBytes)).not.toBe(
    documentArchiveSize(limit, formatBytes),
  );
});

it("accepts only a complete flat ZIP for the exact ordered selection", async () => {
  const files = [entry("Résumé.txt"), entry("帳簿.csv", 0)];
  const values = [Uint8Array.of(7), new Uint8Array(0)];
  const bytes = documentArchiveBytes(files, values);
  const read = (body: Uint8Array, chosen = files) => {
    const response = new Response(new Uint8Array(body), {
      headers: { "content-type": DOCUMENT_ARCHIVE_MIME },
    });
    return readDocumentArchiveResponse(response, new AbortController().signal, chosen);
  };
  expect(unzipSync(await read(bytes))).toEqual({ "Résumé.txt": values[0], "帳簿.csv": values[1] });
  await expect(read(bytes, [...files].reverse())).rejects.toThrow();
  await expect(read(bytes.slice(0, -1))).rejects.toThrow();
  await expect(read(Uint8Array.of(...bytes, 0))).rejects.toThrow();
  const dir = new DataView(bytes.buffer, bytes.byteOffset).getUint32(bytes.length - 6, true);
  for (const offset of [6, 8, 18, 30, dir + 16, dir + 24, dir + 38, dir + 46, bytes.length - 12]) {
    const changed = bytes.slice();
    changed[offset] = changed[offset]! ^ 1;
    await expect(read(changed)).rejects.toThrow();
  }
});
