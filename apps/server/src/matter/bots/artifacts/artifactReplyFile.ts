import {
  ChatFileAttachment,
  MatterBotArtifactCreateRequest,
  type MatterBotArtifactDetail,
} from "@t3tools/contracts";
import { artifactDocxBytes, DOCX_MIME } from "@t3tools/shared/matterArtifactDocx";
import { readTableDocument, tableCsv } from "@t3tools/shared/matterArtifactTable";
import { artifactXlsxBytes, XLSX_MIME } from "@t3tools/shared/matterArtifactXlsx";
import * as Schema from "effect/Schema";

const isArtifactSource = Schema.is(MatterBotArtifactCreateRequest);
const isFileSize = Schema.is(ChatFileAttachment.fields.sizeBytes);
const encoder = new TextEncoder();

function fileStem(title: string) {
  const stem = title
    .replace(/\.(?:md|docx|csv|xlsx|html|jsx|txt)$/i, "")
    .replace(/[^\p{L}\p{M}\p{N}_()-]+/gu, " ")
    .trim();
  // Reserve space for the version and extension even with four-byte UTF-8 characters.
  return Array.from(stem).slice(0, 55).join("").trimEnd() || "Artifact";
}

export function artifactReplyFile(
  artifact: MatterBotArtifactDetail,
  format: "source" | "docx" | "csv" | "xlsx",
): { name: string; mimeType: string; bytes: Uint8Array } | null {
  if (!isArtifactSource(artifact)) return null;
  const { title, version, kind, content } = artifact;
  if (
    !Number.isSafeInteger(version) ||
    version < 1 ||
    !content ||
    !content.isWellFormed() ||
    content.includes("\0")
  )
    return null;

  function file(extension: string, mimeType: string, bytes: Uint8Array) {
    if (!isFileSize(bytes.byteLength)) return null;
    return { name: `${fileStem(title)} v${version}.${extension}`, mimeType, bytes };
  }

  if (format === "source") {
    const bytes = encoder.encode(content);
    if (kind === "doc") return file("md", "text/markdown", bytes);
    if (kind === "html") return file("html.txt", "text/plain", bytes);
    if (kind === "react") return file("jsx.txt", "text/plain", bytes);
    return null;
  }
  if (kind !== "doc") return null;
  if (format === "docx") {
    try {
      return file("docx", DOCX_MIME, artifactDocxBytes(content));
    } catch {
      return null;
    }
  }
  if (format === "csv" || format === "xlsx") {
    const { tables, unsupported } = readTableDocument(content);
    if (unsupported || tables.length !== 1) return null;
    if (format === "xlsx") {
      try {
        return file("xlsx", XLSX_MIME, artifactXlsxBytes(tables[0]!));
      } catch {
        return null;
      }
    }
    return file("csv", "text/csv", encoder.encode("\uFEFF" + tableCsv(tables[0]!)));
  }
  return null;
}
