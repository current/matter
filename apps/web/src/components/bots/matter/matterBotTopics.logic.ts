import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  isMatterBotDirectChat,
  matterBotMainThreadId,
  matterBotTopicThreadId,
  type MatterBotActivity,
  type MatterBotTopic,
  type MatterBotTopicCreateRequest,
  type MatterBotTopics,
  type ProjectId,
  type ScopedThreadRef,
} from "@t3tools/contracts";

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
