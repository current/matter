import {
  backgroundWorkHoldsCompletion,
  backgroundWorkNeedsUserAction,
} from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { MATTER_ROOM_THREAD_PREFIX } from "@t3tools/contracts/matterBotRooms";
import {
  matterBotMainThreadId,
  matterBotTopicThreadId,
  type MatterBotActivity,
  type MatterBotTopic,
  type MatterBotTopicCreateRequest,
  type MatterBotTopics,
  type MatterBotWithActivity,
} from "@t3tools/contracts/matterNativeBots";
import { isListedThreadLineage } from "@t3tools/contracts/orchestrationV2";

type Owner = {
  readonly environmentId: ScopedThreadRef["environmentId"];
  readonly bot: Pick<
    MatterBotWithActivity,
    "id" | "mainThreadId" | "projectId" | "topicsSupported" | "enabled"
  >;
};

type TopicShell = Pick<
  EnvironmentThreadShell,
  | "environmentId"
  | "id"
  | "lineage"
  | "projectId"
  | "archivedAt"
  | "deletedAt"
  | "forkedFrom"
  | "delegatedFrom"
  | "workflowRun"
  | "linkOrigin"
  | "handoff"
> & { readonly source: Pick<EnvironmentThreadShell["source"], "historyOrigin"> };

export function botChatReadOnly(threadId: string, owner: Owner | null) {
  if (threadId.startsWith(MATTER_ROOM_THREAD_PREFIX)) return true;
  if (owner) return !owner.bot.enabled;
  // Never arm a composer while a bot route is still waiting for its roster or family.
  return threadId.startsWith("matter-topic-") || threadId.startsWith("matter-bot-");
}

export function isBotTopic(owner: Owner, shell: TopicShell): boolean {
  return shell.id !== owner.bot.mainThreadId && isBotConversation(owner, shell);
}

export function isBotConversation({ environmentId, bot }: Owner, shell: TopicShell): boolean {
  return (
    bot.topicsSupported === true &&
    shell.environmentId === environmentId &&
    (shell.id === bot.mainThreadId || shell.id.startsWith("matter-topic-")) &&
    shell.lineage.rootThreadId === bot.mainThreadId &&
    bot.mainThreadId === matterBotMainThreadId(bot.id) &&
    shell.lineage.parentThreadId === null &&
    shell.lineage.relationshipToParent === null &&
    isListedThreadLineage(shell.lineage) &&
    shell.forkedFrom === null &&
    shell.delegatedFrom == null &&
    shell.workflowRun == null &&
    shell.handoff?.state !== "departed" &&
    shell.linkOrigin == null &&
    shell.source.historyOrigin !== "v1_import" &&
    shell.archivedAt === null &&
    shell.deletedAt === null &&
    (bot.projectId === null || bot.projectId === shell.projectId)
  );
}

/** Only a sheet opened outside a conversation may default to Main. */
export function botConversationTarget(
  owner: Owner,
  requested: ScopedThreadRef["threadId"] | undefined,
  shell: TopicShell | null,
  main: TopicShell | null,
) {
  const { bot, environmentId } = owner;
  if (bot.mainThreadId !== matterBotMainThreadId(bot.id)) return undefined;
  if (requested === undefined || requested === bot.mainThreadId)
    return { environmentId, threadId: bot.mainThreadId };
  if (
    !shell ||
    shell.id !== requested ||
    !isBotTopic(owner, shell) ||
    !main ||
    main.id !== bot.mainThreadId ||
    !isBotConversation(owner, main) ||
    shell.projectId !== main.projectId
  )
    return undefined;
  return { environmentId, threadId: shell.id };
}

export function checkedBotTopics(owner: Owner, result: MatterBotTopics) {
  if (
    owner.bot.mainThreadId !== matterBotMainThreadId(owner.bot.id) ||
    result.environmentId !== owner.environmentId ||
    result.mainThreadId !== owner.bot.mainThreadId ||
    result.topics.some((topic) => topic.threadId === result.mainThreadId)
  ) {
    throw new Error("Unexpected bot conversations");
  }
  return result;
}

// Keep a lost receipt retryable even if the sheet closes before the host answers.
export function botTopicCreator(makeNonce: () => string) {
  const attempts = new Map<string, string>();
  return async (
    owner: Owner,
    name: string,
    post: (input: MatterBotTopicCreateRequest) => Promise<ScopedThreadRef>,
  ) => {
    const { bot, environmentId } = owner;
    const title = name.trim();
    if (
      !title ||
      title.length > 100 ||
      !bot.enabled ||
      bot.mainThreadId !== matterBotMainThreadId(bot.id) ||
      bot.topicsSupported !== true
    ) {
      throw new Error("Invalid bot conversation");
    }
    const key = JSON.stringify([environmentId, bot.id, bot.mainThreadId, title]);
    const clientNonce = attempts.get(key) ?? makeNonce();
    attempts.set(key, clientNonce);
    const ref = await post({ environmentId, title, clientNonce });
    if (
      ref.environmentId !== environmentId ||
      ref.threadId !== matterBotTopicThreadId(clientNonce)
    ) {
      throw new Error("Unexpected conversation destination");
    }
    if (attempts.get(key) === clientNonce) attempts.delete(key);
    return ref;
  };
}

export function conversationActivity(
  shell: EnvironmentThreadShell,
  topic?: MatterBotTopic,
): MatterBotActivity {
  const reported = topic && topic.updatedAt >= shell.updatedAt ? topic.activity : null;
  if (
    reported === "needs-you" ||
    shell.hasPendingApprovals ||
    shell.hasPendingUserInput ||
    shell.pendingSubagentRequest ||
    shell.hasActionableProposedPlan ||
    backgroundWorkNeedsUserAction(shell.pendingBackgroundTasks)
  )
    return "needs-you";
  const status = shell.runtime?.status ?? shell.source.status;
  if (shell.blockedOnThreadWait || status === "waiting" || status === "queued") return "waiting";
  if (
    shell.remoteWorking ||
    (shell.runningSubagentCount ?? 0) > 0 ||
    status === "preparing" ||
    status === "running" ||
    status === "starting"
  )
    return "working";
  if (
    shell.source.status === "queued" ||
    backgroundWorkHoldsCompletion(shell.pendingBackgroundTasks)
  )
    return "waiting";
  return reported ?? (status === "failed" ? "failed" : "idle");
}

export function activeConversation(activity: MatterBotActivity) {
  return activity === "needs-you" || activity === "working" || activity === "waiting";
}
