import { clampFileAttachmentUploadBytes } from "@t3tools/client-runtime/state/attachments";
import {
  getProviderAttachmentLimitError,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
} from "@t3tools/contracts/chatAttachment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { hostPreviewMimeTypeFromExtension } from "@t3tools/shared/filePreview";
import { useComposerDraftStore } from "../../../composerDraftStore";
import { randomUUID } from "../../../lib/utils";
import {
  classifyComposerAttachmentFile,
  normalizeComposerImageFileMimeType,
  rememberComposerImageBytes,
} from "../../chat/composerAttachmentFiles";

// The mounted composer handles uploads. Only append to the main draft, never a question or queued edit.
export function attachDocumentToDraft(
  thread: ScopedThreadRef,
  name: string,
  bytes: Uint8Array<ArrayBuffer>,
  maxUploadBytes: number | undefined,
) {
  const store = useComposerDraftStore.getState();
  const draft = store.getComposerDraft(thread);
  const existing = [...(draft?.files ?? []), ...(draft?.images ?? [])];
  if (existing.some((entry) => entry.name === name)) return "duplicate";
  const type =
    hostPreviewMimeTypeFromExtension(name.slice(name.lastIndexOf("."))) ??
    "application/octet-stream";
  const file = normalizeComposerImageFileMimeType(new File([bytes], name, { type }));
  const kind = classifyComposerAttachmentFile(file);
  const entry = { file, name, id: randomUUID(), mimeType: file.type, sizeBytes: file.size };
  if (
    !file.size ||
    kind === "unsupported-image" ||
    getProviderAttachmentLimitError([...existing, { ...entry, type: kind }])
  )
    return "limit";
  if (kind === "image") {
    if (file.size > PROVIDER_SEND_TURN_MAX_IMAGE_BYTES) return "limit";
    rememberComposerImageBytes(file, bytes);
    const added = store.addImages(thread, [
      { ...entry, type: "image", previewUrl: URL.createObjectURL(file) },
    ]);
    return added.includes(entry.id) ? "added" : "limit";
  }
  if (!maxUploadBytes || file.size > clampFileAttachmentUploadBytes(maxUploadBytes)) return "limit";
  const added = store.addFiles(thread, [{ ...entry, type: "file" }], { appendReference: false });
  return added.addedIds.includes(entry.id) ? "added" : "limit";
}
