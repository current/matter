import {
  matterBotMainThreadId,
  type MatterBot,
  type MatterBotApplyTopicModels,
  type MatterBotTopicModels,
  type MatterBotTopicModelsResult,
  type ProjectId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import * as Schema from "effect/Schema";
import type { ComposerThreadDraftState } from "../../../composerDraftStore";

const isUuid = Schema.is(Schema.String.check(Schema.isUUID()));
type Topic = MatterBotTopicModels["topics"][number];
export type ModelReviewRow = Omit<Topic, "status"> & {
  status:
    | Topic["status"]
    | MatterBotTopicModelsResult["results"][number]["status"]
    | "draft"
    | "pending";
};

export function matchesTopicReview(
  data: MatterBotTopicModels,
  main: ScopedThreadRef,
  projectId: ProjectId,
  bot: Pick<MatterBot, "id" | "projectId" | "providerInstanceId" | "model" | "options">,
) {
  return (
    data.environmentId === main.environmentId &&
    data.botId === bot.id &&
    data.mainThreadId === main.threadId &&
    main.threadId === matterBotMainThreadId(bot.id) &&
    data.projectId === projectId &&
    (bot.projectId === null || bot.projectId === projectId) &&
    modelSelectionsEqual(data.target, {
      instanceId: bot.providerInstanceId,
      model: bot.model,
      options: bot.options,
    }) &&
    new Set(data.topics.map((row) => row.threadId)).size === data.topics.length &&
    data.topics.every(
      ({ threadId }) =>
        threadId.startsWith("matter-topic-") && isUuid(threadId.slice("matter-topic-".length)),
    )
  );
}

export function localTopicStatus(
  row: ModelReviewRow,
  target: MatterBotTopicModels["target"],
  pending: boolean,
  draft: Pick<
    ComposerThreadDraftState,
    "activeProvider" | "modelSelectionExplicit" | "modelSelectionByProvider"
  > | null,
): ModelReviewRow["status"] {
  if (row.status !== "eligible") return row.status;
  if (row.selection.instanceId !== target.instanceId) return "review";
  if (modelSelectionsEqual(row.selection, target)) return "current";
  if (pending) return "pending";
  if (draft?.modelSelectionExplicit) {
    const pick = draft.activeProvider && draft.modelSelectionByProvider[draft.activeProvider];
    if (!pick || !modelSelectionsEqual(pick, target)) return "draft";
  }
  return "eligible";
}

export function topicModelReceipt(
  request: MatterBotApplyTopicModels,
  response: MatterBotTopicModelsResult | null,
) {
  if (
    !response ||
    request.environmentId !== response.environmentId ||
    request.botId !== response.botId ||
    request.clientNonce !== response.clientNonce ||
    request.topics.length !== response.results.length
  )
    return null;
  const statuses = new Map(response.results.map(({ threadId, status }) => [threadId, status]));
  return statuses.size === request.topics.length &&
    request.topics.every(({ threadId }) => statuses.has(threadId))
    ? statuses
    : null;
}
