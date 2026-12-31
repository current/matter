import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { MatterBotTopics, MatterBotWithActivity } from "@t3tools/contracts/matterNativeBots";

import { isBotConversation } from "./botTopics";

type Owner = {
  environmentId: EnvironmentThreadShell["environmentId"];
  bot: Pick<
    MatterBotWithActivity,
    | "id"
    | "name"
    | "handle"
    | "createdAt"
    | "lastRestore"
    | "archivedAt"
    | "projectId"
    | "mainThreadId"
    | "topicsSupported"
    | "enabled"
  >;
};

// Main is the root in the host's answer, never a fallback for a missing topic.
export function matchesBotTranscriptTarget(
  reviewed: { owner: Owner; shell: EnvironmentThreadShell },
  owner: Owner,
  main: EnvironmentThreadShell | null,
  shell: EnvironmentThreadShell | null,
  topics: MatterBotTopics,
) {
  const { bot, environmentId } = owner;
  const previous = reviewed.owner.bot;
  if (
    reviewed.owner.environmentId !== environmentId ||
    !isBotConversation(reviewed.owner, reviewed.shell) ||
    previous.id !== bot.id ||
    previous.createdAt !== bot.createdAt ||
    previous.lastRestore?.archivedAt !== bot.lastRestore?.archivedAt ||
    previous.name !== bot.name ||
    previous.handle !== bot.handle ||
    previous.projectId !== bot.projectId ||
    previous.mainThreadId !== bot.mainThreadId ||
    bot.archivedAt !== null ||
    !main ||
    main.id !== bot.mainThreadId ||
    !isBotConversation(owner, main) ||
    !shell ||
    !isBotConversation(owner, shell) ||
    shell.projectId !== main.projectId ||
    shell.projectId !== reviewed.shell.projectId ||
    shell.id !== reviewed.shell.id ||
    shell.createdAt !== reviewed.shell.createdAt ||
    shell.title !== reviewed.shell.title ||
    shell.settledOverride !== reviewed.shell.settledOverride ||
    topics.environmentId !== environmentId ||
    topics.mainThreadId !== main.id
  )
    return false;
  if (shell.id === main.id) return true;
  const topic = topics.topics.find((item) => item.threadId === shell.id);
  return topic?.title === shell.title && topic.archived === (shell.settledOverride === "settled");
}
