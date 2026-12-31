import {
  MATTER_DESKTOP_ARCHIVE_LIMIT,
  MATTER_DESKTOP_FILE_BYTES,
  MatterDesktopFilename,
  type MatterDesktopFile,
} from "@t3tools/contracts/matterNativeBots";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { zipSync } from "fflate";
import { readMatterDownload } from "./matterArtifactFile.ts";

export const DOCUMENT_ARCHIVE_MIME = "application/zip";
export const DOCUMENT_ARCHIVE_MAX_FILES = MATTER_DESKTOP_ARCHIVE_LIMIT;
export const DOCUMENT_ARCHIVE_MAX_BYTES = 32 * 1024 * 1024;
const validName = Schema.is(MatterDesktopFilename);
const utf8 = new TextEncoder();

export function documentArchiveName() {
  return (
    "Matter-Documents-" +
    DateTime.formatIso(DateTime.nowUnsafe()).replaceAll(":", "-").slice(0, 19) +
    "Z.zip"
  );
}

function nameKey(name: string) {
  return name.normalize("NFKC").toUpperCase().toLowerCase();
}

export function exportableDocument(file: MatterDesktopFile) {
  if (!validName(file.name) || utf8.encode(file.name).length > 240) return false;
  // Archives can be unpacked on case-insensitive volumes and on Windows.
  const key = nameKey(file.name);
  return (
    validName(key) &&
    !/[<>?"*|]/u.test(key) &&
    !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9]) *\./u.test(key) &&
    file.revision !== undefined &&
    /^[0-9a-f]{64}$/.test(file.revision) &&
    Number.isFinite(Date.parse(file.updatedAt)) &&
    Number.isSafeInteger(file.bytes) &&
    file.bytes >= 0 &&
    file.bytes <= MATTER_DESKTOP_FILE_BYTES
  );
}

export function documentArchiveSelection(files: readonly MatterDesktopFile[]) {
  const bytes = files.reduce((sum, file) => sum + file.bytes, 0);
  return {
    bytes,
    valid:
      files.length > 0 &&
      files.length <= DOCUMENT_ARCHIVE_MAX_FILES &&
      bytes <= DOCUMENT_ARCHIVE_MAX_BYTES &&
      files.every(exportableDocument) &&
      new Set(files.map((file) => nameKey(file.name))).size === files.length,
  };
}

export function documentArchiveSize(bytes: number, format: (count: number) => string) {
  const size = format(bytes);
  return bytes > DOCUMENT_ARCHIVE_MAX_BYTES && size === format(DOCUMENT_ARCHIVE_MAX_BYTES)
    ? `> ${size}`
    : size;
}

export function documentArchiveBytes(
  files: readonly MatterDesktopFile[],
  contents: readonly Uint8Array[],
) {
  if (!documentArchiveSelection(files).valid || files.length !== contents.length) {
    throw new Error("Invalid document selection.");
  }
  return zipSync(
    Object.fromEntries(
      files.map((file, index) => {
        const bytes = contents[index];
        if (bytes?.byteLength !== file.bytes) throw new Error("Document size changed.");
        return [file.name, bytes];
      }),
    ),
    { level: 0 },
  );
}

export async function readDocumentArchiveResponse(
  response: Response,
  signal: AbortSignal,
  files: readonly MatterDesktopFile[],
) {
  const selection = documentArchiveSelection(files);
  if (!selection.valid) {
    void response.body?.cancel().catch(() => undefined);
    throw new Error("Invalid document selection.");
  }
  const names = files.map((file) => utf8.encode(file.name));
  // The host writes a flat, stored ZIP with no comments or extra fields. Each name
  // occurs in both the 30-byte local file header and the 46-byte directory entry.
  const exactBytes = names.reduce(
    (size, name) => size + 76 + name.length * 2,
    selection.bytes + 22,
  );
  const bytes = await readMatterDownload(response, signal, DOCUMENT_ARCHIVE_MIME, { exactBytes });
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 22;
  const invalid = () => new Error("The archive did not match the selected documents.");
  if (
    view.getUint32(end, true) !== 0x06054b50 ||
    view.getUint32(end + 4, true) !== 0 ||
    view.getUint16(end + 8, true) !== files.length ||
    view.getUint16(end + 10, true) !== files.length ||
    view.getUint32(end + 12, true) + view.getUint32(end + 16, true) !== end ||
    view.getUint16(end + 20, true) !== 0
  )
    throw invalid();
  let local = 0;
  let directory = view.getUint32(end + 16, true);
  const start = directory;
  for (const [i, file] of files.entries()) {
    const name = names[i]!;
    const flags = name.length === file.name.length ? 0 : 0x0800;
    if (
      directory + 46 + name.length > end ||
      view.getUint32(local, true) !== 0x04034b50 ||
      view.getUint32(directory, true) !== 0x02014b50 ||
      view.getUint32(directory + 42, true) !== local ||
      view.getUint16(local + 6, true) !== flags ||
      view.getUint16(directory + 8, true) !== flags ||
      view.getUint16(directory + 34, true) !== 0 ||
      view.getUint32(directory + 38, true) !== 0 ||
      view.getUint32(local + 14, true) !== view.getUint32(directory + 16, true) ||
      view.getUint16(local + 8, true) !== 0 ||
      view.getUint16(directory + 10, true) !== 0 ||
      view.getUint32(local + 18, true) !== file.bytes ||
      view.getUint32(directory + 20, true) !== file.bytes ||
      view.getUint32(local + 22, true) !== file.bytes ||
      view.getUint32(directory + 24, true) !== file.bytes ||
      view.getUint16(local + 26, true) !== name.length ||
      view.getUint16(directory + 28, true) !== name.length ||
      view.getUint16(local + 28, true) !== 0 ||
      view.getUint32(directory + 30, true) !== 0 ||
      !name.every((byte, n) => bytes[local + 30 + n] === byte && bytes[directory + 46 + n] === byte)
    )
      throw invalid();
    local += 30 + name.length + file.bytes;
    directory += 46 + name.length;
  }
  if (local !== start || directory !== end) throw invalid();
  return bytes;
}
