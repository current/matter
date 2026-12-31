import type { ChatAttachment } from "@t3tools/contracts/chatAttachment";
import type { OrchestrationV2Run } from "@t3tools/contracts/orchestrationV2";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import * as EventSink from "../../../orchestration-v2/EventSink.ts";

/** Only a null result proves the caller can safely remove the copied attachment. */
export const attachBotReply = Effect.fn("MatterBotArtifacts.attachBotReply")(function* ({
  run,
  attachment,
}: {
  readonly run: OrchestrationV2Run;
  readonly attachment: ChatAttachment;
}) {
  const { threadId, id: runId, activeAttemptId, status, rootNodeId: nodeId } = run;
  if (
    (status !== "running" && status !== "waiting") ||
    activeAttemptId === null ||
    run.completedAt !== null
  ) {
    return null;
  }

  const sink = yield* EventSink.EventSinkV2;
  const ids = yield* IdAllocator.IdAllocatorV2;
  const now = yield* DateTime.now;
  const messageId = yield* ids.allocate.message({ threadId, ordinal: 0 });
  const event = {
    threadId,
    runId,
    ...(nodeId === null ? {} : { nodeId }),
    providerInstanceId: run.providerInstanceId,
    occurredAt: now,
  };
  const reply = {
    threadId,
    runId,
    nodeId,
    text: "",
    attachments: [attachment],
    streaming: false,
    updatedAt: now,
  };
  const result = yield* sink.writeIfRunCurrent({
    threadId,
    runId,
    activeAttemptId,
    expectedStatus: status,
    unlessInterruptRequested: {
      requestId: ids.derive.runSignalTurnItem({ runId, signal: "interrupt-request" }),
      resultId: ids.derive.runSignalTurnItem({ runId, signal: "interrupt-result" }),
    },
    events: [
      {
        ...event,
        id: yield* ids.allocate.event({ threadId }),
        type: "message.updated",
        payload: {
          ...reply,
          id: messageId,
          role: "assistant",
          createdBy: "agent",
          creationSource: "server",
          createdAt: now,
        },
      },
      {
        ...event,
        id: yield* ids.allocate.event({ threadId }),
        type: "turn-item.updated",
        payload: {
          ...reply,
          id: ids.derive.runSignalTurnItem({ runId, signal: `bot-reply:${messageId}` }),
          type: "assistant_message",
          delivery: "async",
          messageId,
          providerThreadId: run.providerThreadId,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 0,
          status: "completed",
          title: null,
          startedAt: now,
          completedAt: now,
        },
      },
    ],
  });
  return result.committed ? messageId : null;
});
