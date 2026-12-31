import { EnvironmentId, ProjectId, ScheduledTaskId } from "@t3tools/contracts/baseSchemas";
import { matterBotMainThreadId, matterBotTopicThreadId } from "@t3tools/contracts/matterNativeBots";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { expect, it } from "vite-plus/test";
import { directReactionId } from "./matterBotReactions.logic";
import { makeStreamingTimelineFixture, makeThreadFixture } from "../../../test-fixtures";
import {
  botChatBelongsTo,
  botTopicActivity,
  botTopicModelChange,
  createdBotTopic,
  topicsForBot,
} from "./matterBotTopics.logic";

const environmentId = EnvironmentId.make("studio");
const other = EnvironmentId.make("laptop");
const botId = "scout";
const main = { environmentId, threadId: matterBotMainThreadId(botId) };
const request = {
  environmentId,
  clientNonce: "19cb4c20-876a-4bbd-a64f-3c5a679ca9e1",
  title: "Review",
};
const id = matterBotTopicThreadId(request.clientNonce);
const projectId = ProjectId.make("work");
const thread = makeThreadFixture({
  environmentId,
  projectId,
  id,
  lineage: { rootThreadId: main.threadId, parentThreadId: null, relationshipToParent: null },
});

const row = {
  threadId: id,
  title: request.title,
  archived: false,
  activity: "idle" as const,
  updatedAt: thread.updatedAt,
};

const bot = {
  id: botId,
  mainThreadId: main.threadId,
  projectId,
  enabled: true,
  archivedAt: null,
  providerInstanceId: thread.modelSelection.instanceId,
  model: thread.modelSelection.model,
  options: [],
};

it("accepts a create receipt only for the same host and attempt, never Main", () => {
  expect(createdBotTopic(request, { environmentId, threadId: id })).toBe(id);
  expect(createdBotTopic(request, { environmentId: other, threadId: id })).toBeNull();
  expect(createdBotTopic(request, main)).toBeNull();
  expect(
    createdBotTopic(
      { ...request, clientNonce: "84322cf7-8c57-4d74-96d8-db8699ae1852" },
      { environmentId, threadId: id },
    ),
  ).toBeNull();
});

it("rejects another computer's list and stale links to a different family or project", () => {
  const data = {
    environmentId,
    mainThreadId: main.threadId,
    topics: [row, { ...row, threadId: main.threadId }],
  };
  expect(topicsForBot(data, main, botId)).toEqual([row]);
  expect(topicsForBot({ ...data, environmentId: other }, main, botId)).toBeNull();
  expect(topicsForBot({ ...data, mainThreadId: null }, main, botId)).toBeNull();
  expect(topicsForBot(data, main, "other")).toBeNull();
  expect(botChatBelongsTo(thread, main, projectId)).toBe(true);
  expect(botChatBelongsTo(thread, { ...main, environmentId: other }, projectId)).toBe(false);
  expect(
    botChatBelongsTo(thread, { ...main, threadId: matterBotMainThreadId("other") }, projectId),
  ).toBe(false);
  expect(botChatBelongsTo(thread, main, ProjectId.make("other"))).toBe(false);
  expect(
    botChatBelongsTo(
      makeThreadFixture({
        environmentId,
        projectId,
        id,
        lineage: { ...thread.lineage, parentThreadId: main.threadId, relationshipToParent: "fork" },
      }),
      main,
      projectId,
    ),
  ).toBe(false);
});

it("blocks archiving for pending work even when the host last reported idle", () => {
  const idle = { activity: "idle" as const, updatedAt: thread.updatedAt };
  expect(botTopicActivity({ ...thread, hasPendingApprovals: true }, idle)).toBe("needs-you");
  expect(botTopicActivity({ ...thread, remoteWorking: true }, idle)).toBe("working");
  expect(
    botTopicActivity({ ...thread, source: { ...thread.source, status: "queued" } }, idle),
  ).toBe("waiting");
  expect(botTopicActivity(thread, { ...idle, activity: "needs-you" })).toBe("needs-you");
});

it("compares the next send with the bot’s exact account and options without overriding a draft", () => {
  const started = { ...thread, itemCount: 1 };
  const otherPick = { ...thread.modelSelection, instanceId: ProviderInstanceId.make("second") };
  const draft = {
    activeProvider: otherPick.instanceId,
    modelSelectionByProvider: { [otherPick.instanceId]: otherPick },
  };
  expect(botTopicModelChange(main, projectId, bot, row, thread, draft)).toEqual({
    current: otherPick,
    target: thread.modelSelection,
  });
  expect(botTopicModelChange(main, projectId, bot, row, started, draft)).toBeNull();
  const explicit = { ...draft, modelSelectionExplicit: true };
  expect(botTopicModelChange(main, projectId, bot, row, started, explicit)?.current).toEqual(
    otherPick,
  );
  const switched = { ...bot, providerInstanceId: otherPick.instanceId };
  expect(botTopicModelChange(main, projectId, switched, row, started, explicit)).toBeNull();
  const options = [{ id: "reasoningEffort", value: "high" }];
  expect(
    botTopicModelChange(main, projectId, { ...switched, options }, row, started, explicit)?.target,
  ).toEqual({ ...otherPick, options });
  expect(
    botTopicModelChange(
      main,
      projectId,
      bot,
      row,
      { ...thread, modelSelection: { ...thread.modelSelection, options } },
      null,
    )?.target,
  ).toEqual(thread.modelSelection);
});

it("limits a model change to the selected idle direct topic on the bot’s host and project", () => {
  const changed = { ...bot, model: "new-model" };
  const change = (shell: typeof thread, topic = row) =>
    botTopicModelChange(main, projectId, changed, topic, shell, null);
  expect(change(thread)?.target.model).toBe(changed.model);
  expect(change({ ...thread, id: main.threadId }, { ...row, threadId: main.threadId })).toBeNull();
  expect(change({ ...thread, id: matterBotTopicThreadId("another") })).toBeNull();
  expect(change({ ...thread, environmentId: other })).toBeNull();
  expect(change({ ...thread, projectId: ProjectId.make("other") })).toBeNull();
  expect(change({ ...thread, hasPendingUserInput: true })).toBeNull();
  expect(
    change({ ...thread, source: { ...thread.source, activityRunStatus: "starting" } }),
  ).toBeNull();
  expect(change({ ...thread, settledOverride: "settled" })).toBeNull();
  expect(change(thread, { ...row, archived: true })).toBeNull();
  expect(
    botTopicModelChange(main, projectId, { ...changed, enabled: false }, row, thread, null),
  ).toBeNull();
  expect(
    botTopicModelChange(main, projectId, changed, { ...row, activity: "working" }, thread, null),
  ).toBeNull();
});

it("targets only saved local human messages and final bot replies, including file-only messages", () => {
  const { threadId, visibleTurnItems } = makeStreamingTimelineFixture();
  const user = visibleTurnItems[0]!;
  const botReply = visibleTurnItems[2]!;
  if (user.item.type !== "user_message" || botReply.item.type !== "assistant_message")
    throw new Error("Missing fixture messages");
  const file = {
    type: "file",
    id: "file",
    name: "note.txt",
    mimeType: "text/plain",
    sizeBytes: 1,
  } as const;
  expect(
    directReactionId(threadId, { ...user, item: { ...user.item, text: "", attachments: [file] } }),
  ).toBe(user.item.messageId);
  expect(directReactionId(threadId, botReply)).toBe(botReply.item.messageId);
  expect(directReactionId(threadId, visibleTurnItems[1]!)).toBeNull();
  expect(
    directReactionId(threadId, { ...botReply, item: { ...botReply.item, streaming: true } }),
  ).toBeNull();
  expect(
    directReactionId(threadId, {
      ...botReply,
      item: { ...botReply.item, phase: "partial_answer" },
    }),
  ).toBeNull();
  expect(
    directReactionId(threadId, {
      ...user,
      item: { ...user.item, scheduledTaskId: ScheduledTaskId.make("scheduled") },
    }),
  ).toBeNull();
  expect(directReactionId(threadId, { ...user, memoryUpkeep: true })).toBeNull();
  expect(directReactionId(threadId, { ...user, visibility: "synthetic" })).toBeNull();
  expect(directReactionId(id, user)).toBeNull();
});
