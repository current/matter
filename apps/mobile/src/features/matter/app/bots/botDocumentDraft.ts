import { clampFileAttachmentUploadBytes } from "@t3tools/client-runtime/state/attachments";
import {
  matterBotMainThreadId,
  type EnvironmentId,
  type MatterDesktopFile,
} from "@t3tools/contracts";
import { hostPreviewMimeTypeFromExtension } from "@t3tools/shared/filePreview";

import {
  createComposerFileAttachment,
  removePersistedComposerAttachmentFile,
} from "../../../../lib/composerImages";
import { scopedThreadKey } from "../../../../lib/scopedEntities";
import { startComposerDraftOperation } from "../../../../state/composerDraftOperations";
import { getQueuedRunEdit } from "../../../../state/queued-run-edit";
import {
  appendComposerDraftAttachments,
  getComposerDraftSnapshot,
  waitForComposerDraftsLoaded,
} from "../../../../state/use-composer-drafts";
import { botDocuments } from "../api/matterBotDocuments";

export async function addBotDocumentToDraft(
  host: EnvironmentId,
  botId: string,
  document: MatterDesktopFile,
  maxUploadBytes: number,
  signal: AbortSignal,
  stillAllowed: () => boolean,
) {
  const maxBytes = clampFileAttachmentUploadBytes(maxUploadBytes);
  if (document.bytes <= 0 || document.bytes > maxBytes) return "size" as const;
  const key = scopedThreadKey(host, matterBotMainThreadId(botId));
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
