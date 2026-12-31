import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  MatterBotTopicCreateRequest,
  matterBotMainThreadId,
} from "@t3tools/contracts/matterNativeBots";
import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts/orchestrationV2";
import * as Schema from "effect/Schema";
import type { ChatFileAttachment } from "../../types";
import { directReactionId } from "../bots/matter/matterBotReactions.logic";

const isTopicNonce = Schema.is(MatterBotTopicCreateRequest.fields.clientNonce);

export function matchesPdfChat(threadId: ThreadId, botId: string, topic: string | undefined) {
  return topic === undefined
    ? threadId === matterBotMainThreadId(botId)
    : threadId === topic &&
        threadId.startsWith("matter-topic-") &&
        isTopicNonce(threadId.slice("matter-topic-".length));
}

export function pdfAttachmentMessage(
  threadId: ThreadId,
  row: OrchestrationV2ProjectedTurnItem | undefined,
  file: ChatFileAttachment,
) {
  if (
    (row?.item.type !== "user_message" && row?.item.type !== "assistant_message") ||
    // Matter posts a bot's file as its own completed, textless message during the run.
    (row.item.type === "assistant_message" &&
      row.item.delivery &&
      (row.item.text !== "" ||
        row.item.providerTurnId !== null ||
        row.item.attachments?.length !== 1)) ||
    row.item.id !== row.sourceItemId ||
    file.source ||
    file.previewUrl !== undefined ||
    file.downloadable === false ||
    file.id.startsWith("pending-") ||
    row.item.attachments?.filter((attachment) => attachment.id === file.id).length !== 1 ||
    !row.item.attachments.some(
      (attachment) =>
        attachment.type === "file" &&
        !("source" in attachment && attachment.source) &&
        attachment.id === file.id &&
        attachment.name === file.name &&
        attachment.mimeType === file.mimeType &&
        attachment.sizeBytes === file.sizeBytes,
    )
  )
    return null;
  return directReactionId(threadId, row);
}
