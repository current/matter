import {
  EnvironmentId,
  matterBotMainThreadId,
  matterBotTopicThreadId,
  ProjectId,
  type MatterBotTopicCreateRequest,
} from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import {
  botChatReadOnly,
  botConversationTarget,
  botTopicCreator,
  checkedBotTopics,
  isBotTopic,
} from "./botTopics";

const environmentId = EnvironmentId.make("office");
const otherHost = EnvironmentId.make("home");
const mainThreadId = matterBotMainThreadId("scout");
const projectId = ProjectId.make("notes");
const bot = { id: "scout", mainThreadId, projectId, topicsSupported: true, enabled: true };
const owner = { environmentId, bot };
const shell = {
  environmentId,
  id: matterBotTopicThreadId("studio"),
  projectId,
  lineage: { rootThreadId: mainThreadId, relationshipToParent: null, parentThreadId: null },
  archivedAt: null,
  deletedAt: null,
  linkOrigin: null,
  forkedFrom: null,
  workflowRun: null,
  delegatedFrom: null,
  handoff: null,
  source: {},
};

it("keeps Main, workers, moved chats and namesakes on another machine out of topic actions", () => {
  expect(isBotTopic(owner, shell)).toBe(true);
  expect(isBotTopic(owner, { ...shell, id: mainThreadId })).toBe(false);
  expect(isBotTopic(owner, { ...shell, environmentId: otherHost })).toBe(false);
  expect(isBotTopic(owner, { ...shell, projectId: ProjectId.make("another") })).toBe(false);
  expect(
    isBotTopic(owner, {
      ...shell,
      lineage: { ...shell.lineage, parentThreadId: mainThreadId, relationshipToParent: "subagent" },
    }),
  ).toBe(false);
  expect(isBotTopic({ environmentId, bot: { ...bot, topicsSupported: false } }, shell)).toBe(false);
  const list = { environmentId, mainThreadId, topics: [] };
  expect(() => checkedBotTopics(owner, { ...list, environmentId: otherHost })).toThrow();
  expect(() =>
    checkedBotTopics(owner, { ...list, mainThreadId: matterBotMainThreadId("other") }),
  ).toThrow();
});

it("never falls back to Main for a missing, replaced or moved topic, even without a pinned project", () => {
  const main = { ...shell, id: mainThreadId };
  const unpinned = { environmentId, bot: { ...bot, projectId: null } };
  expect(botConversationTarget(owner, undefined, null, null)).toEqual({
    environmentId,
    threadId: mainThreadId,
  });
  expect(botConversationTarget(owner, shell.id, shell, main)).toEqual({
    environmentId,
    threadId: shell.id,
  });
  expect(botConversationTarget(owner, shell.id, null, main)).toBeUndefined();
  expect(
    botConversationTarget(owner, shell.id, { ...shell, id: matterBotTopicThreadId("other") }, main),
  ).toBeUndefined();
  expect(
    botConversationTarget(owner, shell.id, shell, { ...main, environmentId: otherHost }),
  ).toBeUndefined();
  expect(
    botConversationTarget(unpinned, shell.id, shell, {
      ...main,
      projectId: ProjectId.make("other"),
    }),
  ).toBeUndefined();
  const paused = { environmentId, bot: { ...bot, enabled: false } };
  expect(botConversationTarget(paused, shell.id, shell, main)?.threadId).toBe(shell.id);
  expect(botChatReadOnly(shell.id, paused)).toBe(true);
  expect(
    botChatReadOnly(mainThreadId, {
      environmentId,
      bot: { ...paused.bot, topicsSupported: false },
    }),
  ).toBe(true);
  expect(botChatReadOnly(shell.id, null)).toBe(true);
  expect(botChatReadOnly(shell.id, owner)).toBe(false);
  expect(botChatReadOnly("ordinary", null)).toBe(false);
});

it("retries the same trimmed name with its original nonce only on its own host until a matching receipt arrives", async () => {
  let next = 0;
  const create = botTopicCreator(() => String(++next));
  const reply = async (request: MatterBotTopicCreateRequest) => ({
    environmentId: request.environmentId,
    threadId: matterBotTopicThreadId(request.clientNonce),
  });
  await expect(
    create(owner, "  Notes  ", async (request) => {
      expect(request).toEqual({ title: "Notes", environmentId, clientNonce: "1" });
      throw new Error("lost");
    }),
  ).rejects.toThrow("lost");
  await expect(create({ ...owner, environmentId: otherHost }, "Notes", reply)).resolves.toEqual({
    environmentId: otherHost,
    threadId: matterBotTopicThreadId("2"),
  });
  await expect(
    create(owner, "Notes", async () => ({ environmentId, threadId: mainThreadId })),
  ).rejects.toThrow();
  await expect(
    create(owner, "Notes", async () => ({
      environmentId: otherHost,
      threadId: matterBotTopicThreadId("1"),
    })),
  ).rejects.toThrow();
  expect((await create(owner, "Notes", reply)).threadId).toBe(matterBotTopicThreadId("1"));
  expect((await create(owner, "Notes", reply)).threadId).toBe(matterBotTopicThreadId("3"));
});
