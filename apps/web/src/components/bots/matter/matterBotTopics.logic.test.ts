import {
  EnvironmentId,
  matterBotMainThreadId,
  matterBotTopicThreadId,
  ProjectId,
} from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { makeThreadFixture } from "../../../test-fixtures";
import {
  botChatBelongsTo,
  botTopicActivity,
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
  const row = {
    threadId: id,
    title: request.title,
    archived: false,
    activity: "idle" as const,
    updatedAt: thread.updatedAt,
  };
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
