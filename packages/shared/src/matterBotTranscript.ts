import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadTranscript } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";

import {
  isAttachmentOnlyBootstrapPrompt,
  replaceComposerContextReferences,
} from "./composerContextReferences.ts";
import { composerFileLinksToPlainText } from "./composerInlineTokens.ts";
import {
  attachmentName,
  fileName,
  literal,
  messageBody,
  singleLine,
} from "./matterTranscriptText.ts";

export function botConversationMarkdown(
  threadId: ThreadId,
  transcript: OrchestrationV2ThreadTranscript,
  labels = { you: "You", bot: "Bot", files: "Attachments" },
) {
  if (threadId !== transcript.threadId) return null;
  const seen = new Set<string>();
  const blocks = ["# " + literal(singleLine(transcript.title) || "Matter")];
  for (const row of transcript.items) {
    const { item } = row;
    if (
      row.visibility !== "local" ||
      row.sourceThreadId !== threadId ||
      item.threadId !== threadId ||
      item.status !== "completed" ||
      item.parentItemId !== null
    )
      continue;
    if (item.type === "user_message") {
      if (
        item.createdBy !== "user" ||
        item.context?.guest ||
        item.scheduledTaskId ||
        item.senderThreadId ||
        item.linkedSender ||
        item.idleCompaction ||
        item.workflowScript
      )
        continue;
    } else if (item.type === "assistant_message") {
      if (item.streaming || item.phase === "commentary") continue;
    } else continue;
    const names = item.attachments?.map((file) => attachmentName(file.name)).filter(Boolean) ?? [];
    if (seen.has(item.messageId)) continue;
    const text =
      item.type === "assistant_message"
        ? item.text
        : isAttachmentOnlyBootstrapPrompt(item.text)
          ? ""
          : composerFileLinksToPlainText(
              replaceComposerContextReferences(item.text, (ref) => ref.label),
            );
    if (!text.trim() && !names.length) continue;
    seen.add(item.messageId);
    const speaker = item.type === "user_message" ? labels.you : labels.bot;
    blocks.push(
      "## " +
        literal(singleLine(speaker)) +
        " · " +
        DateTime.formatIso(item.startedAt ?? item.completedAt ?? item.updatedAt),
      ...messageBody(text, names, labels.files),
    );
  }
  if (blocks.length === 1) return null;
  return { filename: fileName(transcript.title), content: blocks.join("\n\n") + "\n" };
}
