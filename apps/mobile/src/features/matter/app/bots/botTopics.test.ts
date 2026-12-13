import {
  EnvironmentId,
  matterBotMainThreadId,
  matterBotTopicThreadId,
  matterRoomThreadId,
  ProjectId,
  ProviderInstanceId,
  type MatterBotTopicCreateRequest,
  type OrchestrationV2ThreadProjection,
  type ServerConfig,
} from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { makeThreadShellFixture } from "../../../../test-fixtures";
import { botTopicDefault, needsBotDefault, sameTopicDefault } from "./botTopicDefault";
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
  const discussion = matterRoomThreadId(
    "1836ac96-46ff-4711-956a-79dfa34f2498",
    "b75164d7-2850-4141-860a-2398abe66dbd",
  );
  expect(botChatReadOnly(discussion, null)).toBe(true);
  expect(botChatReadOnly(discussion, owner)).toBe(true);
  expect(
    botConversationTarget(owner, discussion, { ...shell, id: discussion }, main),
  ).toBeUndefined();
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

function defaultFixture() {
  const providerInstanceId = ProviderInstanceId.make("studio");
  const options = [
    { id: "effort", value: "high" },
    { id: "fastMode", value: false },
  ];
  const account = {
    instanceId: providerInstanceId,
    driver: "codex",
    displayName: "Studio",
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    models: [{ slug: "writer", name: "Writer", isCustom: false, capabilities: null }],
  };
  const config = { providers: [account] } as unknown as ServerConfig;
  const entry = {
    environmentId,
    bot: { ...bot, archivedAt: null, providerInstanceId, model: "writer", options },
  };
  const chat = makeThreadShellFixture({
    environmentId,
    projectId,
    id: shell.id,
    lineage: shell.lineage,
    providerInstanceId: ProviderInstanceId.make("personal"),
    modelSelection: { instanceId: ProviderInstanceId.make("personal"), model: "writer" },
  });
  const main = { ...chat, id: mainThreadId };
  const topic = {
    threadId: chat.id,
    title: chat.title,
    archived: false,
    activity: "idle" as const,
    updatedAt: chat.updatedAt,
  };
  const projection = {
    thread: { ...chat.source, lineage: chat.lineage },
    runs: [],
    runtimeRequests: [],
    providerThreads: [],
    providerSessions: [],
  } as unknown as OrchestrationV2ThreadProjection;
  return { config, entry, chat, main, topic, projection };
}

it("restores the exact bot account and options and refuses a changed pick after review", () => {
  const { entry, main, chat, topic, config, projection } = defaultFixture();
  const reviewed = botTopicDefault(entry, main, chat, topic, config, "/notes")!;
  expect(reviewed.threadId).toBe(chat.id);
  expect(reviewed.label).toBe("Studio · Writer");
  expect(reviewed.modelSelection).toEqual({
    instanceId: "studio",
    model: "writer",
    options: entry.bot.options,
  });
  const restored = { ...reviewed, previous: reviewed.modelSelection };
  expect(needsBotDefault(restored, undefined)).toBe(false);
  expect(needsBotDefault(restored, chat.modelSelection)).toBe(true);
  expect(
    needsBotDefault({ ...restored, previous: { ...restored.previous, options: [] } }, undefined),
  ).toBe(true);
  const current = botTopicDefault(entry, main, chat, topic, config, "/notes", projection);
  expect(sameTopicDefault(reviewed, current)).toBe(true);
  const changed = { ...entry, bot: { ...entry.bot, options: [{ id: "effort", value: "low" }] } };
  expect(
    sameTopicDefault(
      reviewed,
      botTopicDefault(changed, main, chat, topic, config, "/notes", projection),
    ),
  ).toBe(false);
  expect(
    sameTopicDefault(reviewed, {
      ...reviewed,
      previous: { ...chat.modelSelection, model: "edited" },
    }),
  ).toBe(false);
  expect(sameTopicDefault(reviewed, { ...reviewed, threadId: mainThreadId })).toBe(false);
});

it("requires an available default and an idle, direct topic on its bot’s machine", () => {
  const { entry, main, chat, topic, config, projection } = defaultFixture();
  const resolve = (input: Partial<ReturnType<typeof defaultFixture>>) =>
    botTopicDefault(
      input.entry ?? entry,
      main,
      input.chat ?? chat,
      topic,
      input.config ?? config,
      "/notes",
      input.projection ?? projection,
    );
  expect(resolve({ entry: { ...entry, bot: { ...entry.bot, enabled: false } } })).toBeNull();
  expect(resolve({ chat: { ...chat, hasPendingUserInput: true } })).toBeNull();
  expect(resolve({ chat: { ...chat, environmentId: otherHost } })).toBeNull();
  expect(resolve({ config: { ...config, providers: [] } })).toBeNull();
  const account = config.providers[0]!;
  const duplicate = { ...account, instanceId: ProviderInstanceId.make("studio-alt") };
  expect(resolve({ config: { ...config, providers: [account, duplicate] } })?.label).toBe(
    "Studio (studio) · Writer",
  );
  expect(
    resolve({
      config: { ...config, providers: [{ ...account, availability: "unavailable" }] },
    }),
  ).toBeNull();
  expect(resolve({ entry: { ...entry, bot: { ...entry.bot, model: "missing" } } })).toBeNull();
  expect(
    botTopicDefault(entry, main, main, { ...topic, threadId: mainThreadId }, config, "/notes"),
  ).toBeNull();
  expect(botTopicDefault(entry, main, chat, undefined, config, "/notes")).toBeNull();
  expect(
    botTopicDefault(entry, main, chat, { ...topic, activity: "working" }, config, "/notes"),
  ).toBeNull();
  expect(
    resolve({
      projection: {
        ...projection,
        runtimeRequests: [
          { status: "pending" },
        ] as unknown as OrchestrationV2ThreadProjection["runtimeRequests"],
      },
    }),
  ).toBeNull();
  expect(
    resolve({
      projection: {
        ...projection,
        runs: [{ status: "queued" }] as unknown as OrchestrationV2ThreadProjection["runs"],
      },
    }),
  ).toBeNull();
});
