import {
  formatModelSelectionEffort,
  formatSelectedEffort,
} from "@t3tools/client-runtime/state/thread-execution";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  resolveActiveThreadRun,
  threadSupportsProviderHandoff,
} from "@t3tools/client-runtime/state/thread-workflows";
import type { MatterBotTopic, MatterBotWithActivity } from "@t3tools/contracts/matterNativeBots";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import {
  isLiveSubagentShell,
  isMatterBotDirectChat,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts/orchestrationV2";
import { isProviderAvailable, type ServerConfig } from "@t3tools/contracts/server";
import { modelSelectionsEqual } from "@t3tools/shared/model";

import { buildModelOptions, serverConfigForCwd } from "../../../../lib/modelOptions";
import { activeConversation, botConversationTarget, conversationActivity } from "./botTopics";

type Owner = {
  environmentId: EnvironmentThreadShell["environmentId"];
  bot: Pick<
    MatterBotWithActivity,
    | "id"
    | "mainThreadId"
    | "projectId"
    | "topicsSupported"
    | "enabled"
    | "archivedAt"
    | "providerInstanceId"
    | "model"
    | "options"
  >;
};

export function botTopicDefault(
  owner: Owner,
  main: EnvironmentThreadShell | undefined,
  shell: EnvironmentThreadShell,
  topic: MatterBotTopic | undefined,
  config: ServerConfig | null,
  workspaceRoot: string | undefined,
  projection?: OrchestrationV2ThreadProjection,
) {
  const { bot } = owner;
  if (
    !bot.enabled ||
    bot.archivedAt !== null ||
    !main ||
    !topic ||
    topic.threadId !== shell.id ||
    shell.id === bot.mainThreadId ||
    !botConversationTarget(owner, shell.id, shell, main) ||
    shell.settledOverride === "settled" ||
    topic.archived ||
    shell.handoff?.state === "pending" ||
    shell.handoff?.state === "departing" ||
    shell.source.activeRunId !== null ||
    isLiveSubagentShell(shell.source) ||
    activeConversation(conversationActivity(shell, topic)) ||
    topic.activity === "offline" ||
    !config ||
    !workspaceRoot
  )
    return null;

  if (
    projection &&
    (activeConversation(topic.activity) ||
      projection.thread.id !== shell.id ||
      projection.thread.projectId !== shell.projectId ||
      !isMatterBotDirectChat(projection.thread, main.id) ||
      projection.thread.settledOverride === "settled" ||
      projection.thread.handoff?.state === "departing" ||
      projection.thread.handoff?.state === "pending" ||
      projection.runtimeRequests.some((request) => request.status === "pending") ||
      !modelSelectionsEqual(projection.thread.modelSelection, shell.modelSelection) ||
      (bot.providerInstanceId !== shell.modelSelection.instanceId &&
        !threadSupportsProviderHandoff(projection)) ||
      resolveActiveThreadRun(projection) ||
      projection.runs.some((run) => run.status === "queued"))
  )
    return null;

  const catalog = serverConfigForCwd(config, shell.worktreePath ?? workspaceRoot);
  const provider = catalog.providers.find((item) => item.instanceId === bot.providerInstanceId);
  if (
    !provider ||
    !isProviderAvailable(provider) ||
    !provider.enabled ||
    provider.status === "error" ||
    provider.status === "disabled"
  )
    return null;
  const model =
    provider.models.find((item) => item.slug === bot.model) ??
    provider.models.find((item) => item.aliases?.includes(bot.model));
  if (
    !model ||
    provider.updateRequiredModels?.some((item) => item.slug === model.slug) ||
    provider.subProviders?.some(
      (item) => item.name === model.subProvider && item.unavailableReason !== undefined,
    )
  )
    return null;

  const choices = buildModelOptions(catalog, null, undefined, shell.projectId);
  const option = choices.find(
    (item) => item.selection.instanceId === bot.providerInstanceId && item.slug === model.slug,
  );
  if (!option || option.isHidden || option.isLegacy || option.isUnavailable) return null;
  const name = option.providerBadge?.displayName ?? option.providerLabel;
  const account = choices.some(
    (item) =>
      item.selection.instanceId !== bot.providerInstanceId &&
      (item.providerBadge?.displayName ?? item.providerLabel) === name,
  )
    ? `${name} (${bot.providerInstanceId})`
    : name;
  const label = provider.models.some((item) => item.slug !== model.slug && item.name === model.name)
    ? `${model.name} (${model.slug})`
    : model.name;
  const modelSelection = {
    instanceId: bot.providerInstanceId,
    model: bot.model,
    options: bot.options,
  };
  const effort =
    formatModelSelectionEffort(modelSelection, provider.models) ??
    formatSelectedEffort(modelSelection);
  return {
    threadId: shell.id,
    title: shell.title,
    previous: shell.modelSelection,
    modelSelection,
    label: [account, option.subtitle, [label, effort].filter(Boolean).join(" ")]
      .filter(Boolean)
      .join(", "),
  };
}

export type BotTopicDefault = NonNullable<ReturnType<typeof botTopicDefault>>;

export function needsBotDefault(target: BotTopicDefault, draft: ModelSelection | undefined) {
  return (
    !modelSelectionsEqual(target.previous, target.modelSelection) ||
    (draft !== undefined && !modelSelectionsEqual(draft, target.modelSelection))
  );
}

export function sameTopicDefault(reviewed: BotTopicDefault, current: BotTopicDefault | null) {
  return (
    current !== null &&
    current.threadId === reviewed.threadId &&
    current.title === reviewed.title &&
    current.label === reviewed.label &&
    modelSelectionsEqual(current.previous, reviewed.previous) &&
    modelSelectionsEqual(current.modelSelection, reviewed.modelSelection)
  );
}
