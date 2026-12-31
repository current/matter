import { buildMatterThreadItem } from "@t3tools/client-runtime/matter/timeline-feed";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { matterBotMainThreadId, matterBotTopicThreadId } from "@t3tools/contracts/matterNativeBots";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { expect, it } from "vite-plus/test";

import { scopedThreadKey } from "../../../../lib/scopedEntities";
import { makeThreadShellFixture } from "../../../../test-fixtures";
import type { MachineBot } from "../api/matterBots";
import { groupZenChats } from "./zenChats";

it("keeps bot families scoped to a readable host and never relists workers or orphan topics as ordinary chats", () => {
  const first = EnvironmentId.make("first");
  const second = EnvironmentId.make("second");
  const unreadable = EnvironmentId.make("unreadable");
  const mainThreadId = matterBotMainThreadId("atlas");
  const projectId = ProjectId.make("notes");
  const now = "2026-01-02T00:00:00.000Z";
  const owner: MachineBot = {
    environmentId: first,
    machineLabel: "A",
    bot: {
      id: "atlas",
      name: "Atlas",
      handle: "atlas",
      mainThreadId,
      projectId,
      rolePrompt: "Assistant",
      avatar: { kind: "mascot", shape: 0, color: "white" },
      providerInstanceId: ProviderInstanceId.make("local"),
      model: "local",
      options: [],
      grants: { createBots: false, messageBots: false, delegate: false, browser: false },
      usageCap: null,
      createdBy: "user",
      createdAt: now,
      archivedAt: null,
      activity: "idle",
      topicsSupported: true,
      enabled: true,
    },
  };
  const main = makeThreadShellFixture({
    environmentId: first,
    id: mainThreadId,
    title: "Atlas",
    projectId,
  });
  const topic = makeThreadShellFixture({
    environmentId: first,
    id: matterBotTopicThreadId("garden"),
    title: "Garden",
    projectId,
    lineage: main.lineage,
  });
  const ordinary = makeThreadShellFixture({
    environmentId: first,
    id: ThreadId.make("ordinary"),
    title: "Notes",
  });
  const shells = [
    main,
    topic,
    ordinary,
    { ...main, environmentId: second },
    { ...main, environmentId: unreadable },
    { ...ordinary, environmentId: unreadable },
    { ...topic, id: matterBotTopicThreadId("moved"), projectId: ProjectId.make("other") },
    {
      ...topic,
      id: ThreadId.make("worker"),
      lineage: {
        ...main.lineage,
        parentThreadId: main.id,
        relationshipToParent: "subagent" as const,
      },
    },
    { ...topic, id: matterBotTopicThreadId("archived"), settledOverride: "settled" as const },
    { ...topic, id: matterBotTopicThreadId("hidden"), archivedAt: now },
  ];
  const input = {
    items: shells.map((shell) =>
      buildMatterThreadItem(shell, null, now, { status: "ready", unread: false }),
    ),
    shellByKey: new Map(
      shells.map((shell) => [scopedThreadKey(shell.environmentId, shell.id), shell]),
    ),
    labels: new Map([
      [first, "A"],
      [second, "B"],
    ]),
    online: new Set([first, second]),
    writable: new Set([first]),
    main: "Main",
    chats: "Chats",
    untitled: "Untitled",
    canStartChat: true,
  };
  const { groups } = groupZenChats({
    ...input,
    bots: [owner, { ...owner, environmentId: second }, { ...owner, environmentId: unreadable }],
  });
  expect(
    groups.map((group) => ({
      writable: group.writable,
      keys: group.chats.map((chat) => chat.key),
    })),
  ).toEqual([
    { writable: true, keys: [scopedThreadKey(first, ordinary.id)] },
    { writable: true, keys: [scopedThreadKey(first, main.id), scopedThreadKey(first, topic.id)] },
    { writable: false, keys: [scopedThreadKey(second, main.id)] },
  ]);
  expect(groupZenChats({ ...input, bots: [] }).recent.map((chat) => chat.key)).toEqual([
    scopedThreadKey(first, ordinary.id),
  ]);

  const labels = new Map([
    [first, "Casey’s Studio"],
    [second, "Casey’s Studio"],
  ]);
  const single = groupZenChats({ ...input, labels, bots: [owner] });
  expect(single.recent[0]?.detail).toBe("Atlas");
  expect(single.recent[0]?.identity).toBe("Atlas, @atlas, Casey’s Studio · first");
  const names = (handle: string, hosts = labels) =>
    groupZenChats({
      ...input,
      labels: hosts,
      bots: [owner, { ...owner, environmentId: second, bot: { ...owner.bot, handle } }],
    })
      .groups.slice(1)
      .map((group) => group.name);
  expect(names("maps")).toEqual(["Atlas · @atlas", "Atlas · @maps"]);
  expect(
    names(
      "atlas",
      new Map([
        [first, "Casey’s Studio"],
        [second, "Casey’s Laptop"],
      ]),
    ),
  ).toEqual(["Atlas · Studio", "Atlas · Laptop"]);
  expect(names("atlas")).toEqual(["Atlas · Studio · first", "Atlas · Studio · second"]);
});
