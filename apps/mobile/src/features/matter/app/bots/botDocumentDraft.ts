import { clampFileAttachmentUploadBytes } from "@t3tools/client-runtime/state/attachments";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { MatterBotArtifact } from "@t3tools/contracts/matterBotArtifacts";
import type { MatterDesktopFile } from "@t3tools/contracts/matterNativeBots";
import { hostPreviewMimeTypeFromExtension } from "@t3tools/shared/filePreview";

import {
  createComposerFileAttachment,
  pickComposerFiles,
  removePersistedComposerAttachmentFile,
} from "../../../../lib/composerImages";
import { scopedThreadKey } from "../../../../lib/scopedEntities";
import { startComposerDraftOperation } from "../../../../state/composerDraftOperations";
import { getQueuedRunEdit } from "../../../../state/queued-run-edit";
import {
  appendComposerDraftAttachments,
  appendComposerDraftText,
  getComposerDraftSnapshot,
  waitForComposerDraftsLoaded,
} from "../../../../state/use-composer-drafts";
import { botDocuments } from "../api/matterBotDocuments";

export async function pickBotDraftFiles(
  thread: ScopedThreadRef,
  maxBytes: number,
  stillAllowed: () => boolean,
) {
  const key = scopedThreadKey(thread.environmentId, thread.threadId);
  const operation = startComposerDraftOperation(key);
  const allowed = () => !operation.signal.aborted && stillAllowed();
  try {
    await waitForComposerDraftsLoaded();
    if (!allowed()) return;
    if (getQueuedRunEdit(key)) return "editing" as const;
    const { files, error } = await pickComposerFiles({
      existingCount: getComposerDraftSnapshot(key).attachments.length,
      maxBytes,
      acceptSelection: allowed,
    });
    let added = false;
    try {
      if (!allowed()) return;
      if (getQueuedRunEdit(key)) return "editing" as const;
      if (error) return { error };
      if (!files.length) return;
      const { text } = getComposerDraftSnapshot(key);
      added =
        appendComposerDraftAttachments(key, files, {
          insertion: { text, start: text.length, end: text.length },
          appendReference: true,
          skipImageReferencesWithoutText: true,
          allOrNothing: true,
        }) === 0;
      return added ? ("added" as const) : ("full" as const);
    } finally {
      if (!added)
        await Promise.all(
          files.map((file) => file.fileUri && removePersistedComposerAttachmentFile(file.fileUri)),
        );
    }
  } finally {
    operation.finish();
  }
}

export async function addBotDocumentToDraft(
  { environmentId: host, threadId }: ScopedThreadRef,
  botId: string,
  document: MatterDesktopFile,
  maxUploadBytes: number,
  signal: AbortSignal,
  stillAllowed: () => boolean,
) {
  const maxBytes = clampFileAttachmentUploadBytes(maxUploadBytes);
  if (document.bytes <= 0 || document.bytes > maxBytes) return "size" as const;
  const key = scopedThreadKey(host, threadId);
  const operation = startComposerDraftOperation(key);
  const allowed = () => !signal.aborted && !operation.signal.aborted && stillAllowed();
  try {
    await waitForComposerDraftsLoaded();
    if (!allowed()) return "cancelled" as const;
    if (getQueuedRunEdit(key)) return "editing" as const;
    return await botDocuments.download(host, botId, document, signal, async (file) => {
      if (!allowed()) return "cancelled" as const;
      const { name } = document;
      const attachment = await createComposerFileAttachment({
        uri: file.uri,
        name,
        mimeType:
          file.type ||
          hostPreviewMimeTypeFromExtension(name.slice(name.lastIndexOf("."))) ||
          "application/octet-stream",
        sizeBytes: document.bytes,
        maxBytes,
      });
      let added = false;
      try {
        if (!allowed()) return "cancelled" as const;
        if (getQueuedRunEdit(key)) return "editing" as const;
        if (attachment.sizeBytes !== document.bytes) return "changed" as const;
        const { text, attachments } = getComposerDraftSnapshot(key);
        if (attachments.some((item) => item.name === name)) return "duplicate" as const;
        // The chat may have a selection behind Computer. Never replace it from this sheet.
        added =
          appendComposerDraftAttachments(key, [attachment], {
            insertion: { text, start: text.length, end: text.length },
            appendReference: true,
            allOrNothing: true,
          }) === 0;
        return added ? ("added" as const) : ("full" as const);
      } finally {
        if (!added) await removePersistedComposerAttachmentFile(attachment.fileUri);
      }
    });
  } finally {
    operation.finish();
  }
}

/** Puts text at the end of a chat's draft. The person reads it there and sends it. */
export async function addTextToDraft(
  { environmentId, threadId }: ScopedThreadRef,
  text: string,
  stillAllowed: () => boolean = () => true,
) {
  const key = scopedThreadKey(environmentId, threadId);
  const operation = startComposerDraftOperation(key);
  try {
    await waitForComposerDraftsLoaded();
    if (operation.signal.aborted || !stillAllowed()) return "cancelled";
    if (getQueuedRunEdit(key)) return "editing";
    appendComposerDraftText(key, getComposerDraftSnapshot(key).text ? "\n\n" + text : text);
    return "added";
  } finally {
    operation.finish();
  }
}

export async function addBotArtifactFeedbackToDraft(
  threadRef: ScopedThreadRef,
  artifact: Pick<MatterBotArtifact, "id" | "version">,
  feedback: string,
  stillAllowed: () => boolean,
) {
  if (!feedback.trim()) return "cancelled";
  const request = [
    `Read Matter artifact ${artifact.id} with matter_bot_artifact_read. If the latest version is not ${artifact.version}, stop and tell me.`,
    "Apply my feedback to the whole artifact.",
    `Use matter_bot_artifact_update on the same artifact with expectedVersion ${artifact.version}. Stop on conflict.`,
    feedback.trim(),
  ].join("\n\n");
  return addTextToDraft(threadRef, request, stillAllowed);
}
