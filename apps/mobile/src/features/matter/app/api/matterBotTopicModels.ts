import type { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  matterBotMainThreadId,
  MatterBotApplyTopicModels,
  MatterBotTopicModels,
  MatterBotTopicModelsResult,
  type MatterBotWithActivity,
} from "@t3tools/contracts/matterNativeBots";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import * as Schema from "effect/Schema";

type Owner = {
  environmentId: MatterBotTopicModels["environmentId"];
  bot: Pick<
    MatterBotWithActivity,
    | "id"
    | "name"
    | "handle"
    | "mainThreadId"
    | "projectId"
    | "enabled"
    | "archivedAt"
    | "createdAt"
    | "lastRestore"
    | "topicsSupported"
    | "topicModelsSupported"
    | "providerInstanceId"
    | "model"
    | "options"
  >;
};

export function topicModelIdentity({ environmentId, bot }: Owner) {
  return JSON.stringify([
    environmentId,
    bot.id,
    bot.name,
    bot.handle,
    bot.createdAt,
    bot.lastRestore,
    bot.archivedAt,
    bot.mainThreadId,
    bot.projectId,
    bot.enabled,
    bot.topicsSupported,
    bot.topicModelsSupported,
    bot.providerInstanceId,
    bot.model,
    bot.options,
  ]);
}

const decodeReview = Schema.decodeUnknownSync(MatterBotTopicModels);
const decodeResult = Schema.decodeUnknownSync(MatterBotTopicModelsResult);
const isRequest = Schema.is(MatterBotApplyTopicModels);
const isUuid = Schema.is(MatterBotApplyTopicModels.fields.clientNonce);

export function checkedTopicModels(
  { environmentId, bot }: Owner,
  projectId: ProjectId,
  value: unknown,
) {
  const review = decodeReview(value);
  if (
    !bot.enabled ||
    bot.archivedAt !== null ||
    !bot.topicsSupported ||
    !bot.topicModelsSupported ||
    review.environmentId !== environmentId ||
    review.botId !== bot.id ||
    review.mainThreadId !== matterBotMainThreadId(bot.id) ||
    review.mainThreadId !== bot.mainThreadId ||
    review.projectId !== projectId ||
    (bot.projectId !== null && bot.projectId !== projectId) ||
    !modelSelectionsEqual(review.target, {
      instanceId: bot.providerInstanceId,
      model: bot.model,
      options: bot.options,
    }) ||
    new Set(review.topics.map((row) => row.threadId)).size !== review.topics.length ||
    review.topics.some(
      (row) =>
        !row.threadId.startsWith("matter-topic-") ||
        !isUuid(row.threadId.slice("matter-topic-".length)) ||
        (row.status === "eligible" &&
          (row.selection.instanceId !== review.target.instanceId ||
            modelSelectionsEqual(row.selection, review.target))),
    )
  ) {
    throw new Error("Unexpected model review");
  }
  return review;
}

export function topicModelRequest(
  review: MatterBotTopicModels,
  ids: readonly ThreadId[],
  clientNonce: string,
) {
  const selected = new Set(ids);
  const topics = review.topics
    .filter((row) => selected.has(row.threadId) && row.status === "eligible")
    .map(({ threadId, token }) => ({ threadId, token }));
  const body = { environmentId: review.environmentId, botId: review.botId, clientNonce, topics };
  if (selected.size !== ids.length || topics.length !== ids.length || !isRequest(body))
    throw new Error("Invalid model selection");
  return body;
}

export function checkedTopicModelResults(body: MatterBotApplyTopicModels, value: unknown) {
  const reply = decodeResult(value);
  const expected = new Set(body.topics.map((row) => row.threadId));
  if (
    reply.environmentId !== body.environmentId ||
    reply.botId !== body.botId ||
    reply.clientNonce !== body.clientNonce ||
    reply.results.length !== body.topics.length ||
    reply.results.some((row) => !expected.delete(row.threadId)) ||
    expected.size !== 0
  ) {
    throw new Error("Unexpected model update receipt");
  }
  return reply.results;
}
