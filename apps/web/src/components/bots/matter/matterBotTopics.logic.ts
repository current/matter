import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  matterBotMainThreadId,
  matterBotTopicThreadId,
  type MatterBot,
  type MatterBotActivity,
  type MatterBotTopic,
  type MatterBotTopicCreateRequest,
  type MatterBotTopics,
} from "@t3tools/contracts/matterNativeBots";
import { isLiveSubagentShell, isMatterBotDirectChat } from "@t3tools/contracts/orchestrationV2";
import { createModelSelection, draftModelPickMatchesThread } from "@t3tools/shared/model";
import type { ComposerThreadDraftState } from "../../../composerDraftStore";
import { draftModelSelectionApplies, threadHasStarted } from "../../../lib/chatThreadActions";

export function botChatBelongsTo(
  shell: EnvironmentThreadShell,
  main: ScopedThreadRef,
  projectId: ProjectId | null,
) {
  return (
    shell.environmentId === main.environmentId &&
    (projectId === null || shell.projectId === projectId) &&
    shell.handoff?.state !== "departing" &&
    isMatterBotDirectChat(shell.source, main.threadId)
  );
}

export function topicsForBot(data: MatterBotTopics | null, main: ScopedThreadRef, botId: string) {
  if (
    data?.environmentId !== main.environmentId ||
    data.mainThreadId !== main.threadId ||
    main.threadId !== matterBotMainThreadId(botId)
  )
    return null;
  return data.topics.filter((topic) => topic.threadId !== main.threadId);
}

export function createdBotTopic(request: MatterBotTopicCreateRequest, result: ScopedThreadRef) {
  return result.environmentId === request.environmentId &&
    result.threadId === matterBotTopicThreadId(request.clientNonce)
    ? result.threadId
    : null;
}

export function botTopicActivity(
  shell: EnvironmentThreadShell | null,
  topic?: Pick<MatterBotTopic, "updatedAt" | "activity">,
): MatterBotActivity {
  // A completed run can arrive on the shell stream before the picker is refreshed.
  const reported =
    topic && (!shell || topic.updatedAt >= shell.updatedAt) ? topic.activity : "idle";
  if (!shell || reported === "offline") return reported;
  if (
    shell.hasPendingApprovals ||
    shell.hasPendingUserInput ||
    shell.hasActionableProposedPlan ||
    shell.pendingSubagentRequest ||
    reported === "needs-you"
  )
    return "needs-you";
  if (
    shell.blockedOnThreadWait ||
    shell.source.status === "queued" ||
    shell.source.activityRunStatus === "waiting" ||
    shell.source.status === "waiting"
  )
    return "waiting";
  if (
    shell.runtime?.activeRunId ||
    shell.source.status === "running" ||
    shell.source.status === "preparing" ||
    shell.source.status === "starting" ||
    shell.remoteWorking ||
    shell.runningSubagentCount ||
    shell.pendingBackgroundTasks.length ||
    reported === "working"
  )
    return "working";
  if (shell.source.status === "failed") return "failed";
  return reported;
}

export function botTopicModelChange(
  main: ScopedThreadRef,
  projectId: ProjectId,
  bot: Pick<
    MatterBot,
    | "id"
    | "mainThreadId"
    | "projectId"
    | "enabled"
    | "archivedAt"
    | "providerInstanceId"
    | "model"
    | "options"
  >,
  row: MatterBotTopic,
  shell: EnvironmentThreadShell | null,
  draft: Pick<
    ComposerThreadDraftState,
    "activeProvider" | "modelSelectionByProvider" | "modelSelectionExplicit"
  > | null,
) {
  if (
    !bot.enabled ||
    bot.archivedAt !== null ||
    bot.mainThreadId !== main.threadId ||
    matterBotMainThreadId(bot.id) !== main.threadId ||
    (bot.projectId !== null && bot.projectId !== projectId) ||
    !shell ||
    shell.id !== row.threadId ||
    !shell.id.startsWith("matter-topic-") ||
    !botChatBelongsTo(shell, main, projectId) ||
    shell.handoff?.state === "pending" ||
    row.archived ||
    shell.settledOverride === "settled" ||
    shell.archivedAt !== null ||
    isLiveSubagentShell(shell.source) ||
    (row.activity !== "idle" && row.activity !== "failed")
  )
    return null;
  const activity = botTopicActivity(shell, row);
  if (activity !== "idle" && activity !== "failed") return null;

  const current =
    draft?.activeProvider && draftModelSelectionApplies(draft, threadHasStarted(shell))
      ? (draft.modelSelectionByProvider[draft.activeProvider] ?? shell.modelSelection)
      : shell.modelSelection;
  const target = createModelSelection(bot.providerInstanceId, bot.model, bot.options);
  return draftModelPickMatchesThread(current, target) ? null : { current, target };
}
