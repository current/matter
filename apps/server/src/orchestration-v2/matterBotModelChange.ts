import { CommandId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { MatterBot } from "@t3tools/contracts/matterNativeBots";
import { ModelSelection } from "@t3tools/contracts/modelSelection";
import {
  isLiveSubagentShell,
  isMatterBotDirectChat,
  type OrchestrationV2ServerCommand,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { ProjectionStoreV2Shape } from "./ProjectionStore.ts";
import type { ProjectStoreV2 } from "./ProjectStore.ts";

const Review = Schema.Struct({
  commandId: CommandId,
  threadId: ThreadId,
  mainThreadId: ThreadId,
  projectId: ProjectId,
  previous: ModelSelection,
  target: ModelSelection,
  updatedAt: Schema.String,
});
export type BotModelReview = typeof Review.Type;
const isReview = Schema.is(Review);
const isUuid = Schema.is(MatterBot.fields.id);
const isSelection = Schema.is(ModelSelection);

export function matchesBotModelReview(
  command: OrchestrationV2ServerCommand,
  review: BotModelReview,
) {
  return (
    isReview(review) &&
    command.type === "thread.model-selection.set" &&
    review.commandId === command.commandId &&
    review.threadId === command.threadId &&
    review.mainThreadId.startsWith("matter-bot-") &&
    isUuid(review.mainThreadId.slice("matter-bot-".length)) &&
    (review.threadId === review.mainThreadId ||
      (review.threadId.startsWith("matter-topic-") &&
        isUuid(review.threadId.slice("matter-topic-".length)))) &&
    review.previous.instanceId === review.target.instanceId &&
    !modelSelectionsEqual(review.previous, review.target) &&
    isSelection(command.modelSelection) &&
    modelSelectionsEqual(review.target, command.modelSelection)
  );
}

export function botChatBusy(thread: OrchestrationV2ThreadShell) {
  return (
    isLiveSubagentShell(thread) ||
    thread.activeRunId !== null ||
    thread.blockedOnThreadWait ||
    thread.hasActionableProposedPlan ||
    (thread.pendingGuestMessageCount ?? 0) > 0 ||
    (thread.runningSubagentCount ?? 0) > 0 ||
    thread.limitRecovery?.autoResume === true
  );
}

// Read only persisted state. The same check runs under the dispatch locks and in the write transaction.
export const readBotModelState = Effect.fn("Orchestrator.readBotModelState")(function* (
  review: BotModelReview,
  projections: ProjectionStoreV2Shape,
  projects: ProjectStoreV2["Service"],
  family?: ReadonlyArray<OrchestrationV2ThreadShell>,
) {
  const { threadId, mainThreadId, projectId, previous } = review;
  const shells =
    family ??
    (yield* projections.getShellSnapshot({ threadIds: [mainThreadId, threadId] })).threads;
  const main = shells.find((shell) => shell.id === mainThreadId);
  const topic = shells.find((shell) => shell.id === threadId);
  const live = (shell: OrchestrationV2ThreadShell) =>
    shell.projectId === projectId &&
    isMatterBotDirectChat(shell, mainThreadId) &&
    shell.settledAt === null &&
    shell.settledOverride !== "settled" &&
    (!shell.handoff || shell.handoff.state === "failed");
  if (!main || !topic || !live(main) || !live(topic)) return "changed" as const;
  const project = yield* projects.get(projectId);
  if (
    Option.isNone(project) ||
    project.value.archivedAt !== null ||
    project.value.deletedAt !== null
  )
    return "changed" as const;
  if (botChatBusy(topic)) return "busy" as const;
  // Held messages are deliberately absent from the shell's latest run.
  const work = yield* projections.getThreadRecords(
    threadId,
    ["runs", "runtimeRequests", "contextTransfers", "turnItems"],
    {
      runStatuses: ["queued", "preparing", "starting", "running", "waiting"],
      runtimeRequestStatuses: ["pending"],
      contextTransferStatuses: ["pending"],
      turnItemTypes: ["handoff_request", "feedback_request", "secret_request", "link_request"],
      turnItemStatuses: ["pending", "running", "waiting"],
    },
  );
  if (
    work.runs.length ||
    work.runtimeRequests.length ||
    work.contextTransfers.length ||
    work.turnItems.length
  )
    return "busy" as const;
  const context = yield* projections.getThreadProviderContext(threadId, previous.instanceId);
  const { thread, providerSessions, providerThreads } = context;
  if (providerThreads.some((t) => t.status === "active")) return "busy" as const;
  if (
    thread.providerInstanceId !== previous.instanceId ||
    !modelSelectionsEqual(thread.modelSelection, previous) ||
    DateTime.formatIso(thread.updatedAt) !== review.updatedAt
  )
    return "changed" as const;
  // A blank topic has no session to hand off. A missing binding on a used chat is ambiguous.
  if (thread.activeProviderThreadId === null) {
    if (
      providerSessions.length ||
      providerThreads.length ||
      topic.itemCount ||
      (yield* projections.getRunCount(threadId)) ||
      (yield* projections.getMessageCount(threadId))
    )
      return "changed" as const;
  } else if (
    !providerThreads.some(
      (t) =>
        t.id === thread.activeProviderThreadId &&
        t.appThreadId === threadId &&
        t.ownerNodeId === null &&
        t.providerInstanceId === previous.instanceId &&
        t.nativeThreadRef !== null,
    ) ||
    !providerSessions.some((session) => session.providerInstanceId === previous.instanceId)
  )
    return "changed" as const;
  return context;
});
