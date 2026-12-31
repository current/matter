import {
  getProviderAttachmentLimitError,
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
} from "@t3tools/contracts/chatAttachment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  MATTER_ROOM_FILE_LIMIT,
  MatterBotRoomAttachments,
} from "@t3tools/contracts/matterBotRooms";
import * as Schema from "effect/Schema";

import {
  resolveComposerDraftKey,
  useComposerDraftStore,
  type ComposerFileAttachment,
  type ComposerImageAttachment,
} from "../../../composerDraftStore";
import {
  awaitAttachmentUploads,
  getUploadedAttachments,
  readAttachmentUpload,
  refreshExpiredAttachmentUploads,
  releaseDraftAttachment,
  retryAttachmentUpload,
  startAttachmentUpload,
} from "../../../lib/attachmentUploadQueue";
import { prepareImageForAttachment } from "../../../lib/imageCompression";
import { randomUUID } from "../../../lib/utils";
import {
  classifyComposerAttachmentFile,
  composerFileAttachmentMimeType,
  normalizeComposerImageFileMimeType,
} from "../../chat/composerAttachmentFiles";
import type { RoomSendAttempt } from "./matterBotRoomView";

const isRoomFiles = Schema.is(MatterBotRoomAttachments);

export type RoomUpload = ComposerImageAttachment | ComposerFileAttachment;

export function currentRoomDraft(target: ScopedThreadRef) {
  const store = useComposerDraftStore.getState();
  const key = resolveComposerDraftKey(store, target);
  return key ? store.draftsByThreadKey[key] : undefined;
}

function fits(target: ScopedThreadRef, files: readonly File[]) {
  const draft = currentRoomDraft(target);
  return (
    (draft?.images.length ?? 0) + (draft?.files.length ?? 0) + files.length <=
    MATTER_ROOM_FILE_LIMIT
  );
}

export async function addRoomFiles(target: ScopedThreadRef, files: readonly File[]) {
  if (!fits(target, files)) return "limit";
  const staged: RoomUpload[] = [];
  for (const raw of files) {
    if (!raw.size || !raw.name.trim() || raw.name.length > 255) return "invalid";
    const file = normalizeComposerImageFileMimeType(raw);
    const kind = classifyComposerAttachmentFile(file);
    if (kind === "unsupported-image") return "invalid";
    const id = randomUUID();
    if (kind === "image") {
      const result = await prepareImageForAttachment(file, PROVIDER_SEND_TURN_MAX_IMAGE_BYTES);
      if (!result.ok) return "invalid";
      staged.push({
        type: "image",
        id,
        name: result.file.name,
        file: result.file,
        mimeType: result.file.type,
        sizeBytes: result.file.size,
        previewUrl: "",
      });
    } else {
      if (file.size > PROVIDER_SEND_TURN_MAX_FILE_BYTES) return "oversize";
      staged.push({
        type: "file",
        id,
        name: file.name,
        file,
        mimeType: composerFileAttachmentMimeType(file),
        sizeBytes: file.size,
      });
    }
  }
  if (!fits(target, files)) return "limit";
  const draft = currentRoomDraft(target);
  if (
    getProviderAttachmentLimitError([...(draft?.images ?? []), ...(draft?.files ?? []), ...staged])
  )
    return "images";
  const store = useComposerDraftStore.getState();
  for (const image of staged) {
    if (image.type === "image") {
      const previewUrl = URL.createObjectURL(image.file);
      const added = store.addImages(target, [{ ...image, previewUrl }]);
      if (!added.length) {
        URL.revokeObjectURL(previewUrl);
        continue;
      }
    } else if (!store.addFiles(target, [image], { appendReference: false }).committedIds.length)
      continue;
    startAttachmentUpload({ image, environmentId: target.environmentId, draftTarget: target });
  }
  return "added";
}

export function removeRoomUpload(target: ScopedThreadRef, file: RoomUpload) {
  releaseDraftAttachment(file);
  const store = useComposerDraftStore.getState();
  if (file.type === "image") store.removeImage(target, file.id);
  else store.removeFile(target, file.id);
}

export function clearSentRoomDraft(
  target: ScopedThreadRef,
  attempt: RoomSendAttempt,
  recovering: boolean,
) {
  const draft = currentRoomDraft(target);
  if (!draft) return;
  const original = draft === attempt.draft.deref();
  if (recovering && !original) return;
  for (const file of [...draft.images, ...draft.files]) {
    if (attempt.fileIds.includes(file.id)) removeRoomUpload(target, file);
  }
  if (attempt.request.replyTo && draft.replyTo?.citation.messageId === attempt.request.replyTo) {
    useComposerDraftStore.getState().setReplyTo(target, null);
  }
  if (original) useComposerDraftStore.getState().setPrompt(target, "");
}

export async function uploadedRoomFiles(
  target: ScopedThreadRef,
  files: readonly RoomUpload[],
): Promise<MatterBotRoomAttachments | null> {
  if (!files.length) return [];
  const input = { environmentId: target.environmentId, draftTarget: target };
  for (const image of files) {
    if (readAttachmentUpload(image.id)?.status === "failed")
      retryAttachmentUpload({ ...input, image });
    else startAttachmentUpload({ ...input, image });
  }
  await awaitAttachmentUploads(files.map((file) => file.id));
  await refreshExpiredAttachmentUploads({ ...input, images: files });
  const attachments = getUploadedAttachments({ ...input, images: files });
  return isRoomFiles(attachments) ? attachments : null;
}
