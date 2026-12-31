import type { CommandId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  MATTER_ROOM_THREAD_PREFIX,
  matterRoomThreadBinding,
} from "@t3tools/contracts/matterBotRooms";
import {
  MatterBotTopicCreateRequest,
  matterBotMainThreadId,
} from "@t3tools/contracts/matterNativeBots";
import {
  IDLE_COMPACTION_TEXT,
  isMatterRoomThread,
  type OrchestrationV2AppThread,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2ServerCommand,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

const isUuid = Schema.is(Schema.String.check(Schema.isUUID()));
const isTitle = Schema.is(MatterBotTopicCreateRequest.fields.title);
const roomMessagePrefix = "matter-room:";
type Message = Extract<OrchestrationV2ServerCommand, { type: "message.dispatch" }>;

// Malformed ids are reserved too. Only the exact binding can authorize a launch or delivery.
export const reservedRoomThread = (id: string | undefined) =>
  id?.startsWith(MATTER_ROOM_THREAD_PREFIX) === true;

export function liveRoomHistory(
  thread: OrchestrationV2AppThread | OrchestrationV2ThreadShell,
  room: NonNullable<ReturnType<typeof matterRoomThreadBinding>>,
) {
  return (
    thread.createdBy === "user" &&
    thread.creationSource === "server" &&
    (!thread.handoff || thread.handoff.state === "failed") &&
    isMatterRoomThread(thread, room.roomId, room.botId)
  );
}

export function blockedRoomCommand(command: OrchestrationV2ServerCommand) {
  switch (command.type) {
    case "thread.create":
      return (
        (reservedRoomThread(command.threadId) && command.matterBotTopicOf === undefined) ||
        reservedRoomThread(command.initialMessage?.senderThreadId) ||
        reservedRoomThread(command.delegatedFrom?.threadId)
      );
    case "message.dispatch":
      return (
        reservedRoomThread(command.senderThreadId) ||
        reservedRoomThread(command.linkedSender?.threadId) ||
        reservedRoomThread(command.sourcePlanRef?.threadId)
      );
    case "thread.merge_back":
    case "thread.fork":
      return (
        reservedRoomThread(command.sourceThreadId) || reservedRoomThread(command.targetThreadId)
      );
    case "thread.created.record":
      return (
        reservedRoomThread(command.parentThreadId) || reservedRoomThread(command.targetThreadId)
      );
    case "delegated_task.remote.request":
      return (
        reservedRoomThread(command.parentThreadId) ||
        reservedRoomThread(command.remoteChild.threadId)
      );
    case "delegated_task.request":
    case "delegated_task.remote.start":
    case "delegated_task.remote.complete":
    case "delegated_task.remote.stop":
    case "delegated_task.wake-policy":
    case "delegated_task.completion-delivery.acknowledge":
    case "delegated_task.completion-delivery.dispose":
      return reservedRoomThread(command.parentThreadId);
    case "thread.metadata.update":
      return (
        reservedRoomThread(command.threadId) &&
        (command.continuation !== undefined ||
          command.expectedEmpty === true ||
          command.regenerateTitle === true)
      );
    case "thread.pull-request.watch":
      return command.watching && reservedRoomThread(command.threadId);
    case "thread.pull-request-watch.sync":
    case "link_request.record":
      return command.wake !== undefined && reservedRoomThread(command.threadId);
    case "queued-message.promote-to-steer":
    case "queued-run.edit":
    case "queued-run.reorder":
    case "queued-run.start":
    case "thread.guest-message.submit":
    case "thread.workspace.move":
    case "thread.project.adopt-folder":
    case "thread.handoff.update":
      return reservedRoomThread(command.threadId);
    default:
      return false;
  }
}

export function validBotTopicTarget(input: {
  readonly threadId?: ThreadId;
  readonly matterBotTopicOf?: ThreadId;
  readonly title: string;
  readonly titleRenamed?: boolean | undefined;
}) {
  const { threadId, matterBotTopicOf } = input;
  if (threadId === undefined || matterBotTopicOf === undefined) return false;
  const room = matterRoomThreadBinding(threadId);
  if (room !== null)
    return (
      matterBotTopicOf === matterBotMainThreadId(room.botId) &&
      input.titleRenamed === true &&
      isTitle(input.title) &&
      input.title.trim() === input.title
    );
  return (
    matterBotTopicOf.startsWith("matter-bot-") &&
    threadId.startsWith("matter-topic-") &&
    isUuid(threadId.slice("matter-topic-".length))
  );
}

export function authorizedRoomDelivery(
  input: Pick<Message, "threadId" | "commandId" | "messageId" | "createdBy" | "creationSource">,
  authority: { readonly threadId: ThreadId; readonly commandId: CommandId } | null,
) {
  return (
    authority?.threadId === input.threadId &&
    authority.commandId === input.commandId &&
    input.createdBy === "system" &&
    input.creationSource === "server" &&
    String(input.messageId) === input.commandId &&
    input.commandId.startsWith(roomMessagePrefix) &&
    isUuid(input.commandId.slice(roomMessagePrefix.length))
  );
}

// The provider can finish before it reads a message-mode answer or a background wake.
export const roomSteerRetry = (command: Message) =>
  command.commandId.startsWith("command:steer-follow-up:effect:") ||
  (command.steerFollowUpOfRunId !== undefined &&
    command.commandId ===
      `command:unread-steer:${command.steerFollowUpOfRunId}:${command.messageId}`);

export function allowedRoomMessage(
  command: Message,
  authority: Parameters<typeof authorizedRoomDelivery>[1],
  previous: OrchestrationV2ConversationMessage | undefined,
) {
  if (
    command.scheduledTaskId !== undefined ||
    command.senderThreadId !== undefined ||
    command.linkedSender !== undefined ||
    command.guestMessageId !== undefined ||
    command.delegatedCompletion !== undefined ||
    command.context !== undefined ||
    command.sourcePlanRef !== undefined ||
    command.titleSeed !== undefined ||
    command.deliveryIntent !== undefined ||
    command.freshContext ||
    command.outputSchema !== undefined ||
    command.unattended ||
    command.refuseWhileRequestPending?.hold
  )
    return false;

  const {
    manualContinuationOfRunId: manual,
    restartContinuationOfRunId: restart,
    usageLimitContinuationOfRunId: usage,
    idleCompaction: compact,
  } = command;
  const kinds = [manual, restart, usage, compact].filter((kind) => kind !== undefined).length;
  if (previous)
    return (
      kinds === 0 &&
      (command.dispatchMode.type === "queue_after_active" ||
        command.dispatchMode.type === "start_immediately") &&
      previous.threadId === command.threadId &&
      previous.id === command.messageId &&
      (command.steerFollowUpOfRunId === undefined ||
        previous.runId === command.steerFollowUpOfRunId) &&
      previous.role === "user" &&
      previous.createdBy === command.createdBy &&
      previous.creationSource === command.creationSource &&
      ((previous.createdBy === "user" &&
        previous.id.startsWith("async-answer:") &&
        previous.creationSource === "server") ||
        (previous.createdBy === "agent" && previous.notification !== undefined)) &&
      previous.text === command.text &&
      Equal.equals(previous.attachments, command.attachments) &&
      Equal.equals(previous.notification, command.notification)
    );
  if (
    command.steerFollowUpOfRunId !== undefined ||
    command.steerFollowUpAfterRunOrdinal !== undefined
  )
    return false;
  if (command.createdBy === "system")
    return (
      kinds === 0 &&
      command.usageLimitRecoveryRequestId === undefined &&
      command.notification === undefined &&
      command.dispatchMode.type === "queue_after_active" &&
      authorizedRoomDelivery(command, authority)
    );
  if (
    command.attachments.length !== 0 ||
    command.messageId.startsWith(roomMessagePrefix) ||
    command.commandId.startsWith(roomMessagePrefix) ||
    (usage === undefined && command.usageLimitRecoveryRequestId !== undefined)
  )
    return false;
  if (kinds === 0)
    return (
      command.createdBy === "agent" &&
      (command.creationSource === "provider" || command.creationSource === "server") &&
      command.commandId === `provider-continuation:${command.messageId}` &&
      command.dispatchMode.type === "queue_after_active" &&
      command.notification !== undefined &&
      command.notification.source.kind !== "delegated_task"
    );
  if (kinds !== 1 || command.dispatchMode.type !== "start_immediately") return false;
  // A manual resume has no prompt of its own. Dispatch verifies the source run under the lock.
  if (manual !== undefined)
    return (
      command.createdBy === "user" &&
      (command.creationSource === "web" ||
        command.creationSource === "mobile" ||
        command.creationSource === "server") &&
      command.notification === undefined &&
      (command.text === "" || command.text === "Continue where you left off.")
    );
  if (command.createdBy !== "agent" || command.creationSource !== "server") return false;
  if (restart !== undefined)
    return (
      command.commandId === `command:restart-continuation:${restart}` &&
      command.messageId === `message:restart-continuation:${restart}` &&
      command.notification?.source.kind === "system"
    );
  if (command.notification !== undefined) return false;
  if (usage !== undefined)
    return (
      command.commandId.startsWith(`limit-resume:${command.threadId}:${usage}:`) &&
      String(command.messageId) === command.commandId &&
      command.text === "Continue where you left off."
    );
  return (
    compact === "beforeCacheExpires" &&
    command.commandId === `server:${command.messageId}` &&
    command.messageId.startsWith(`idle-compact:${command.threadId}:`) &&
    command.text === IDLE_COMPACTION_TEXT
  );
}
