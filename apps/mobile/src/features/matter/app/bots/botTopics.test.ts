import { EnvironmentId, ProjectId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import { matterRoomThreadId } from "@t3tools/contracts/matterBotRooms";
import {
  MATTER_BOT_MODEL_BATCH,
  matterBotMainThreadId,
  matterBotTopicThreadId,
  type MatterBotTopicModels,
  type MatterBotTopicCreateRequest,
} from "@t3tools/contracts/matterNativeBots";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerConfig } from "@t3tools/contracts/server";
import { expect, it } from "vite-plus/test";

import { makeThreadShellFixture } from "../../../../test-fixtures";
import {
  checkedTopicModels,
  checkedTopicModelResults,
  topicModelIdentity,
  topicModelRequest,
} from "../api/matterBotTopicModels";
import {
  createTopicModelPicker,
  localModelStatus,
  type TopicModelView,
} from "./botTopicModels.logic";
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
    title: "Writing",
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
  expect(reviewed.label).toBe("Studio, Writer high");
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
    "Studio (studio), Writer high",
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

function modelFixture() {
  const botId = "19487b38-473e-4c58-b208-61d44f7d5663";
  const clientNonce = "debebe77-c577-44ab-b4b6-6b797442a86b";
  const { entry, chat, topic } = defaultFixture();
  const bot = {
    ...entry.bot,
    id: botId,
    name: "Scout",
    handle: "scout",
    createdAt: "2026-12-01",
    mainThreadId: matterBotMainThreadId(botId),
    topicModelsSupported: true,
  };
  const target = { instanceId: bot.providerInstanceId, model: bot.model, options: bot.options };
  const topics = Array.from({ length: MATTER_BOT_MODEL_BATCH + 1 }, (_, i) => ({
    threadId: matterBotTopicThreadId(`aa193e88-816d-41eb-9582-${String(i).padStart(12, "0")}`),
    title: chat.title,
    selection: { ...target, options: [{ id: "effort", value: "low" }] },
    status: "eligible" as const,
    token: String(i).padStart(64, "0"),
  }));
  const review = {
    environmentId,
    botId,
    mainThreadId: bot.mainThreadId,
    projectId,
    target,
    topics,
  } satisfies MatterBotTopicModels;
  return { owner: { environmentId, bot }, clientNonce, review, chat, topic };
}

it("binds checked topics to the bot, its exact default and a complete one-use receipt", () => {
  const { owner, review, clientNonce } = modelFixture();
  const first = review.topics[0]!;
  const second = review.topics[1]!;
  const read = (changes: Partial<MatterBotTopicModels>) =>
    checkedTopicModels(owner, projectId, { ...review, ...changes });
  expect(
    read({ target: { ...review.target, options: [...review.target.options].reverse() } }).topics,
  ).toHaveLength(review.topics.length);
  for (const changes of [
    { environmentId: otherHost },
    { projectId: null },
    { mainThreadId },
    { botId: clientNonce },
    { target: { ...review.target, options: [] } },
    { topics: [first, first] },
    { topics: [{ ...first, threadId: mainThreadId }] },
    {
      topics: [
        {
          ...first,
          selection: { ...first.selection, instanceId: ProviderInstanceId.make("personal") },
        },
      ],
    },
  ])
    expect(() => read(changes)).toThrow();
  for (const changed of [{ enabled: false }, { topicModelsSupported: false }]) {
    expect(() =>
      checkedTopicModels({ ...owner, bot: { ...owner.bot, ...changed } }, projectId, review),
    ).toThrow();
  }
  expect(
    topicModelIdentity({
      ...owner,
      bot: { ...owner.bot, lastRestore: { archivedAt: "2026-12-10", awaitingResume: false } },
    }),
  ).not.toBe(topicModelIdentity(owner));
  for (const ids of [
    [],
    [mainThreadId],
    [first.threadId, first.threadId],
    review.topics.map((row) => row.threadId),
  ]) {
    expect(() => topicModelRequest(review, ids, clientNonce)).toThrow();
  }
  const body = topicModelRequest(review, [first.threadId, second.threadId], clientNonce);
  expect(body.topics).toEqual([first, second].map(({ threadId, token }) => ({ threadId, token })));
  const results = [
    { threadId: second.threadId, status: "busy" },
    { threadId: first.threadId, status: "updated" },
  ];
  const reply = { environmentId, botId: review.botId, clientNonce, results };
  expect(checkedTopicModelResults(body, reply)).toEqual(results);
  for (const changes of [
    { environmentId: otherHost },
    { botId: clientNonce },
    { clientNonce: review.botId },
    { results: results.slice(1) },
    { results: [results[0], results[0]] },
    { results: [results[0], { threadId: mainThreadId, status: "updated" }] },
  ]) {
    expect(() => checkedTopicModelResults(body, { ...reply, ...changes })).toThrow();
  }
});

it("rechecks a topic's saved choice and skips local sends, edits and divergent draft picks", () => {
  const { review, chat, topic } = modelFixture();
  const row = review.topics[0]!;
  const original = {
    ...chat,
    id: row.threadId,
    modelSelection: row.selection,
    providerInstanceId: row.selection.instanceId,
  };
  const status = (pending: boolean, pick?: typeof review.target, current = original) =>
    localModelStatus(row, review.target, original, current, topic, pending, pick);
  expect(status(false)).toBe("eligible");
  expect(status(false, review.target)).toBe("eligible");
  expect(status(false, { ...review.target, options: [{ id: "effort", value: "medium" }] })).toBe(
    "draft",
  );
  expect(status(true)).toBe("pending");
  expect(status(false, undefined, { ...original, title: "renamed" })).toBe("changed");
  expect(status(false, undefined, { ...original, hasPendingUserInput: true })).toBe("busy");
});

it("limits batched taps, retires an edited confirmation, and sends only still-ready selections once", async () => {
  const { review } = modelFixture();
  let view: TopicModelView = { step: "closed" };
  const picker = createTopicModelPicker(view, (next) => {
    view = next;
  });
  const sent: (readonly ThreadId[])[] = [];
  let blocked: ThreadId | undefined;
  const query = {
    ownsReview: () => true,
    current: () => true,
    read: async () => review,
    status: (row: MatterBotTopicModels["topics"][number]) =>
      row.threadId === blocked ? ("pending" as const) : row.status,
    apply: async (_: MatterBotTopicModels, ids: readonly ThreadId[]) => {
      sent.push(ids);
      return ids.map((threadId) => ({ threadId, status: "updated" as const }));
    },
    refresh: () => {},
  };
  await picker.open(view, query);
  const initial = view;
  expect(view).toMatchObject({ step: "choose", selected: [] });
  picker.review(initial);
  for (const item of review.topics) picker.toggle(initial, item.threadId);
  const selected = review.topics.slice(0, MATTER_BOT_MODEL_BATCH).map((item) => item.threadId);
  expect(view).toMatchObject({ selected });
  picker.review(view);
  const old = view;
  picker.edit(view);
  picker.review(view);
  await picker.apply(old);
  expect(sent).toHaveLength(0);
  blocked = selected[0];
  const confirm = view;
  await Promise.all([picker.apply(confirm), picker.apply(confirm)]);
  expect(sent).toEqual([selected.slice(1)]);
  expect(view).toMatchObject({
    step: "results",
    rows: expect.arrayContaining([
      expect.objectContaining({ status: "pending", threadId: blocked }),
    ]),
  });
  picker.close(view);
  await picker.open(view, query);
  picker.toggle(initial, selected[1]!);
  await picker.apply(confirm);
  expect(view).toMatchObject({ step: "choose", selected: [] });
  expect(sent).toHaveLength(1);
});

it("retires a single-topic review on access loss or dismissal, even if its late reply matches a new review", async () => {
  const { review } = modelFixture();
  const single = review.topics[0]!.threadId;
  let current = true;
  let view: TopicModelView = { step: "closed" };
  const picker = createTopicModelPicker(view, (next) => {
    view = next;
  });
  const receipt = Promise.withResolvers<readonly []>();
  let calls = 0;
  let authorized = () => false;
  const query = {
    single,
    ownsReview: () => current,
    current: () => current,
    read: async () => review,
    status: () => "eligible" as const,
    apply: async (
      _: MatterBotTopicModels,
      ids: readonly ThreadId[],
      signal: AbortSignal,
      allowed: () => boolean,
    ) => {
      calls++;
      expect(ids).toEqual([single]);
      authorized = () => !signal.aborted && allowed();
      return receipt.promise;
    },
    refresh: () => {},
  };
  await picker.open(view, query);
  current = false;
  await picker.apply(view);
  expect(calls).toBe(0);
  picker.close(view);
  current = true;
  await picker.open(view, query);
  const old = view;
  const pending = picker.apply(view);
  expect(authorized()).toBe(true);
  current = false;
  expect(authorized()).toBe(false);
  picker.close();
  current = true;
  await picker.open(view, query);
  expect(authorized()).toBe(false);
  receipt.resolve([]);
  await pending;
  await picker.apply(old);
  expect(view).toMatchObject({ step: "confirm", selected: [single] });
  expect(calls).toBe(1);
});

it("withholds an encoded batch if a send starts while authorization is being prepared", async () => {
  const { review } = modelFixture();
  const [first, second] = review.topics;
  let view: TopicModelView = { step: "closed" };
  const picker = createTopicModelPicker(view, (next) => {
    view = next;
  });
  let sending = false;
  await picker.open(view, {
    ownsReview: () => true,
    current: () => true,
    read: async () => review,
    status: (row) => (sending && row === first ? "pending" : row.status),
    apply: async (_, ids, _signal, allowed) => {
      sending = true;
      if (!allowed()) throw new Error("Local send started");
      return ids.map((threadId) => ({ threadId, status: "updated" as const }));
    },
    refresh: () => {},
  });
  picker.toggle(view, first!.threadId);
  picker.toggle(view, second!.threadId);
  picker.review(view);
  await picker.apply(view);
  expect(view).toMatchObject({
    step: "results",
    rows: [{ status: "pending" }, { status: "notSent" }],
  });
});
