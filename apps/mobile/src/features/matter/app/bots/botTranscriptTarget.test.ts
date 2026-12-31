import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { matterBotMainThreadId, matterBotTopicThreadId } from "@t3tools/contracts/matterNativeBots";
import { expect, it } from "vite-plus/test";

import { makeThreadShellFixture } from "../../../../test-fixtures";
import { matchesBotTranscriptTarget } from "./botTranscriptTarget";

const environmentId = EnvironmentId.make("office");
const mainThreadId = matterBotMainThreadId("scout");
const main = makeThreadShellFixture({ environmentId, id: mainThreadId });
const bot = {
  id: "scout",
  mainThreadId,
  name: "Scout",
  handle: "scout",
  createdAt: main.createdAt,
  projectId: null,
  archivedAt: null,
  enabled: false,
  topicsSupported: true,
};
const owner = { environmentId, bot };
const shell = { ...main, id: matterBotTopicThreadId("studio"), title: "Studio" };
const topic = {
  threadId: shell.id,
  title: shell.title,
  updatedAt: shell.updatedAt,
  archived: false,
  activity: "offline" as const,
};
const topics = { environmentId, mainThreadId, topics: [topic] };
const reviewed = { owner, shell };

it("binds the export to the reviewed conversation even when the bot is paused", () => {
  const primary = { owner, shell: main };
  expect(matchesBotTranscriptTarget(primary, owner, main, main, topics)).toBe(true);
  expect(matchesBotTranscriptTarget(reviewed, owner, main, shell, topics)).toBe(true);
  expect(matchesBotTranscriptTarget(reviewed, owner, main, main, topics)).toBe(false);
  expect(matchesBotTranscriptTarget(reviewed, owner, main, shell, { ...topics, topics: [] })).toBe(
    false,
  );
  expect(
    matchesBotTranscriptTarget(reviewed, owner, main, shell, {
      ...topics,
      topics: [{ ...topic, title: "Renamed" }],
    }),
  ).toBe(false);
  expect(
    matchesBotTranscriptTarget(
      reviewed,
      owner,
      main,
      { ...shell, deletedAt: shell.updatedAt },
      topics,
    ),
  ).toBe(false);
});

it("rejects a namesake on another host, a restored bot, or a conversation moved with its root", () => {
  const other = EnvironmentId.make("home");
  expect(
    matchesBotTranscriptTarget(
      reviewed,
      { ...owner, environmentId: other },
      { ...main, environmentId: other },
      { ...shell, environmentId: other },
      { ...topics, environmentId: other },
    ),
  ).toBe(false);
  const restored = { ...bot, lastRestore: { archivedAt: shell.updatedAt, awaitingResume: false } };
  expect(
    matchesBotTranscriptTarget(reviewed, { ...owner, bot: restored }, main, shell, topics),
  ).toBe(false);
  const projectId = ProjectId.make("other");
  expect(
    matchesBotTranscriptTarget(
      reviewed,
      owner,
      { ...main, projectId },
      { ...shell, projectId },
      topics,
    ),
  ).toBe(false);
});
