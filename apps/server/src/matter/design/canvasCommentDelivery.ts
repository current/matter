import { CommandId, MessageId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";

import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import type { CanvasCommentAsk } from "./canvasCommentAsk.ts";

/**
 * Sends an asked comment into its chat as a queued user message, so an idle or closed chat starts
 * a turn (and shows as working) and a running one takes it next. Same key, same command: a retry
 * replays instead of sending twice.
 */
export const deliverCanvasCommentAsk = Effect.fn("MatterDesign.deliverCommentAsk")(function* (
  ask: CanvasCommentAsk,
) {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const shell = yield* threads.getThreadShell(ask.chat);
  if (shell === null || shell.deletedAt !== null)
    return yield* Effect.fail({ message: "The linked chat no longer exists." });
  yield* threads.sendToThread({
    projectId: shell.projectId,
    commandId: CommandId.make(`design-comment:${ask.key}`),
    threadId: shell.id,
    messageId: MessageId.make(`design-comment:${ask.key}`),
    text: ask.text,
    attachments: [],
    mode: "queue",
    createdBy: "user",
    creationSource: "server",
  });
});
