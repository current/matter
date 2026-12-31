import { asideFileNameOfPath, isAsideFilePath } from "@t3tools/client-runtime/matter/aside";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { hostPreviewMimeTypeFromExtension } from "@t3tools/shared/filePreview";

import type { FilePreviewSource } from "../../../../components/ui/FilePreviewModal.types";
import { asideMediaFile } from "./asideApi";

/**
 * Files an Aside answer links or embeds. The server rewrites their markdown targets to its
 * authenticated files route, which the markdown view can't sign, so they are read to local files.
 */
export const isAsideAnswerFile = isAsideFilePath;

function answerFileType(href: string) {
  const name = asideFileNameOfPath(href);
  const dot = name.lastIndexOf(".");
  const mimeType =
    (dot < 0 ? null : hostPreviewMimeTypeFromExtension(name.slice(dot))) ??
    "application/octet-stream";
  return { name, mimeType };
}

export async function asideAnswerImageSource(environmentId: EnvironmentId, href: string) {
  return { uri: await asideMediaFile(environmentId, href, answerFileType(href).mimeType) };
}

export async function asideAnswerFilePreview(
  environmentId: EnvironmentId,
  href: string,
): Promise<FilePreviewSource> {
  const { name, mimeType } = answerFileType(href);
  const uri = await asideMediaFile(environmentId, href, mimeType);
  const kind = mimeType.startsWith("image/")
    ? "image"
    : mimeType === "application/pdf"
      ? "pdf"
      : "document";
  return { kind, uri, name, mimeType };
}
