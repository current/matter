import {
  PROVIDER_SEND_TURN_MAX_INPUT_CHARS,
  type ChatAttachment,
  type ChatFileAttachment,
} from "@t3tools/contracts/chatAttachment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { OrchestrationV2Run } from "@t3tools/contracts/orchestrationV2";
import { SKILL_MENTION_PATTERN } from "@t3tools/shared/composerInlineTokens";
import { File } from "expo-file-system";
import { msg } from "gt-react-native";

import { readPdfPageText } from "../../../../../modules/t3-native-controls";
import { mSource as m } from "gt-react-native";
import {
  downloadAttachmentForPreview,
  type AttachmentPreviewFile,
} from "../../../../lib/attachmentDownload";
import { scopedThreadKey } from "../../../../lib/scopedEntities";
import { refreshAssetUrl } from "../../../../state/assets";
import { appAtomRegistry } from "../../../../state/atom-registry";
import {
  hasComposerDraftOperations,
  startComposerDraftOperation,
} from "../../../../state/composerDraftOperations";
import { getQueuedRunEdit, isQueuedRunEditSaving } from "../../../../state/queued-run-edit";
import {
  appendComposerDraftText,
  captureComposerDraftInsertion,
  composerContextImportsAtom,
  composerDraftsAtom,
  composerDraftsLoadedAtom,
  rememberComposerDraftSelection,
} from "../../../../state/use-composer-drafts";
import {
  reactionMessageId,
  type ChatAssistantItem,
  type ChatTurnEntry,
  type ChatUserItem,
} from "./chatTranscriptRows";

type Message = ChatUserItem | ChatAssistantItem;

export function isQuotablePdf(file: ChatAttachment): file is ChatFileAttachment {
  return (
    file.type === "file" &&
    !("source" in file && file.source) &&
    !file.id.startsWith("pending-") &&
    /^[a-z0-9_-]{1,128}$/i.test(file.id) &&
    file.mimeType.toLowerCase() === "application/pdf" &&
    file.name.trim() === file.name &&
    /.+\.pdf$/i.test(file.name) &&
    !/[:\\/\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/u.test(file.name) &&
    Number.isSafeInteger(file.sizeBytes) &&
    file.sizeBytes > 0 &&
    file.sizeBytes <= 8 * 1024 * 1024
  );
}

export function currentPdfMessage(
  item: Message,
  file: ChatFileAttachment,
  entries: readonly ChatTurnEntry[],
  run:
    | Pick<OrchestrationV2Run, "id" | "status" | "threadId" | "userMessageId" | "unattended">
    | undefined,
) {
  if (
    !run ||
    run.id !== item.runId ||
    run.threadId !== item.threadId ||
    run.status !== "completed" ||
    run.unattended
  )
    return false;
  const starter = entries.find(
    ({ item: input }) => input.type === "user_message" && input.messageId === run.userMessageId,
  );
  if (
    !starter ||
    starter.item.type !== "user_message" ||
    starter.sourceItemId !== starter.item.id ||
    starter.item.runId !== run.id ||
    !reactionMessageId(starter, item.threadId) ||
    starter.item.text.startsWith("<matter_room ") ||
    starter.item.linkedSender ||
    starter.item.workflowScript
  )
    return false;

  const entry = entries.find((row) => row.sourceItemId === item.id);
  if (!entry || reactionMessageId(entry, item.threadId) !== item.messageId) return false;
  const live = entry.item;
  if (
    live.type !== item.type ||
    live.id !== item.id ||
    live.runId !== item.runId ||
    live.updatedAt.epochMilliseconds !== item.updatedAt.epochMilliseconds ||
    (live.type === "user_message"
      ? live.linkedSender || live.workflowScript
      : live.delivery &&
        (live.delivery !== "async" ||
          live.text !== "" ||
          live.providerTurnId !== null ||
          live.attachments?.length !== 1))
  )
    return false;
  const matches = live.attachments?.filter((attachment) => attachment.id === file.id);
  const copy = matches?.[0];
  return (
    matches?.length === 1 &&
    !!copy &&
    isQuotablePdf(copy) &&
    copy.name === file.name &&
    copy.mimeType === file.mimeType &&
    copy.sizeBytes === file.sizeBytes
  );
}

// PDF text must stay literal even when it looks like a context chip, file, model or skill.
function literal(text: string) {
  return text
    .replaceAll("](", "]\\(")
    .replace(/(^|\s)@/g, "$1\\@")
    .replace(/model:(?=[a-z][a-z0-9_-]*\/)/gi, "\\$&")
    .replace(
      SKILL_MENTION_PATTERN,
      (token, space: string) => space + "\\" + token.slice(space.length),
    );
}

export type PdfPage = { page: number; pageCount: number; text: string };

export function startPdfQuote(
  thread: ScopedThreadRef,
  file: ChatFileAttachment,
  allowed: () => boolean,
  onClose: (reason: "closed" | "failed" | "full") => void,
) {
  const key = scopedThreadKey(thread.environmentId, thread.threadId);
  const draft = appAtomRegistry.get(composerDraftsAtom)[key];
  const editable = () =>
    appAtomRegistry.get(composerDraftsLoadedAtom) &&
    appAtomRegistry.get(composerDraftsAtom)[key] === draft &&
    !appAtomRegistry.get(composerContextImportsAtom)[key] &&
    !getQueuedRunEdit(key) &&
    !isQueuedRunEditSaving(key) &&
    allowed();
  if (!isQuotablePdf(file) || !editable() || hasComposerDraftOperations(key)) return null;

  const operation = startComposerDraftOperation(key);
  const controller = new AbortController();
  const { signal } = controller;
  let copy: AttachmentPreviewFile | null = null;
  let reading = false;
  let count = 0;
  let preview: PdfPage | null = null;
  const unsubscribe = appAtomRegistry.subscribe(composerDraftsAtom, (drafts) => {
    if (drafts[key] !== draft) close();
  });
  const cancel = () => close();
  operation.signal.addEventListener("abort", cancel);
  function close(reason: "closed" | "failed" | "full" = "closed") {
    if (signal.aborted) return;
    controller.abort();
    operation.signal.removeEventListener("abort", cancel);
    unsubscribe();
    operation.finish();
    if (!reading) copy?.dispose();
    onClose(reason);
  }
  function current() {
    if (signal.aborted) return false;
    if (editable()) return true;
    close();
    return false;
  }

  async function read(page: number) {
    if (!current() || reading || !Number.isSafeInteger(page) || page < 1 || page > (count || 1))
      return;
    reading = true;
    preview = null;
    try {
      if (!copy) {
        const url = await refreshAssetUrl(
          thread.environmentId,
          {
            _tag: "attachment",
            attachmentId: file.id,
            fileName: file.name,
            mimeType: file.mimeType,
            disposition: "attachment",
          },
          signal,
        );
        if (!current()) return;
        if (!url) throw new Error("PDF unavailable");
        copy = await downloadAttachmentForPreview({ url, attachment: file, signal });
        if (!current()) return;
      }
      if (!copy || new File(copy.uri).size !== file.sizeBytes) throw new Error("PDF changed");
      const { pageCount, text } = await readPdfPageText(copy.uri, page);
      if (!current()) return;
      if (
        !Number.isSafeInteger(pageCount) ||
        pageCount < page ||
        (count && pageCount !== count) ||
        typeof text !== "string" ||
        text.length > 12_000
      )
        throw new Error("Invalid PDF page");
      count = pageCount;
      preview = {
        page,
        pageCount,
        text: text.replace(/\r\n?|[\v\f\u0085\u2028\u2029]/g, "\n").trim(),
      };
      return preview;
    } catch {
      if (current()) close("failed");
    } finally {
      // PDFKit can still be using the file when the sheet or draft goes away.
      reading = false;
      if (signal.aborted) copy?.dispose();
    }
  }

  function add(shown: PdfPage) {
    if (!current() || preview !== shown || !shown.text) return false;
    const { text, start, end } = captureComposerDraftInsertion(key);
    const label = m(
      msg`PDF excerpt from ${{ name: JSON.stringify(literal(file.name)) }}, page ${{ page: shown.page }}`,
    );
    const quote = `${text ? "\n\n" : ""}${label}\n> ${literal(shown.text).replaceAll("\n", "\n> ")}\n\n`;
    if (text.length + quote.length > PROVIDER_SEND_TURN_MAX_INPUT_CHARS) {
      close("full");
      return false;
    }
    preview = null;
    close();
    appendComposerDraftText(key, quote);
    rememberComposerDraftSelection(key, text + quote, { start, end });
    return true;
  }
  return { close: cancel, read, add };
}
