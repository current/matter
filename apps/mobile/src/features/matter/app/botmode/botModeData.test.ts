import { botPinKey } from "@t3tools/client-runtime/matter/bot-pins";
import { defaultBotInstructions } from "@t3tools/client-runtime/matter/bot-presets";
import { buildMatterThreadItem } from "@t3tools/client-runtime/matter/timeline-feed";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  matterBotMainThreadId,
  matterBotTopicThreadId,
  type MatterBotActivity,
} from "@t3tools/contracts/matterNativeBots";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { describe, expect, it } from "vite-plus/test";

import { scopedThreadKey } from "../../../../lib/scopedEntities";
import { makeThreadShellFixture } from "../../../../test-fixtures";
import type { MachineBot } from "../api/matterBots";
import { buildBotModeData, searchBotMode, type BotModeInput } from "./botModeData";

const host = EnvironmentId.make("host");
const away = EnvironmentId.make("away");
const projectId = ProjectId.make("notes");
const now = "2026-01-02T00:00:00.000Z";

function machineBot(
  id: string,
  name: string,
  activity: MatterBotActivity,
  environmentId = host,
): MachineBot {
  return {
    environmentId,
    machineLabel: environmentId,
    bot: {
      id,
      name,
      handle: id,
      mainThreadId: matterBotMainThreadId(id),
      projectId,
      rolePrompt: "Assistant",
      avatar: { kind: "mascot", shape: 0, color: "violet" },
      providerInstanceId: ProviderInstanceId.make("local"),
      model: "local",
      options: [],
      grants: { createBots: false, messageBots: false, delegate: false, browser: false },
      usageCap: null,
      createdBy: "user",
      createdAt: now,
      archivedAt: null,
      activity,
      topicsSupported: true,
      enabled: true,
    },
  };
}

function input(bots: readonly MachineBot[], overrides: Partial<BotModeInput> = {}): BotModeInput {
  return {
    bots,
    online: new Set([host]),
    writable: new Set([host]),
    activity: (entry) => entry.bot.activity,
    items: [],
    shellByKey: new Map(),
    labels: new Map([[host, "Host"]]),
    machineNames: new Map([[host, "Host"]]),
    replies: new Map(),
    rooms: [],
    pins: [],
    ground: "dark",
    loaded: true,
    canAddBot: true,
    status: (activity) => activity,
    text: {
      main: "Main",
      chats: "Chats",
      untitled: "New Chat",
      resting: (line) =>
        line.kind === "line" ? line.text : line.kind === "preset" ? line.label : "No messages yet",
      signIn: (site) => `Sign in needed on ${site}`,
    },
    ...overrides,
  };
}

/** Atlas's main chat and `count` topics, the newest last. */
function atlasChats(count: number) {
  const atlas = machineBot("atlas", "Atlas", "idle");
  const main = makeThreadShellFixture({
    environmentId: host,
    id: matterBotMainThreadId("atlas"),
    title: "Atlas",
    projectId,
  });
  const topics = Array.from({ length: count }, (_, index) =>
    makeThreadShellFixture({
      environmentId: host,
      id: matterBotTopicThreadId(`topic-${index}`),
      title: `Topic ${index}`,
      projectId,
      lineage: main.lineage,
    }),
  );
  const shells = [main, ...topics];
  return {
    atlas,
    items: shells.map((shell, index) => ({
      ...buildMatterThreadItem(shell, null, now, { status: "ready", unread: false }),
      activityAt: new Date(Date.parse(now) + index * 60_000).toISOString(),
    })),
    shellByKey: new Map(
      shells.map((shell) => [scopedThreadKey(shell.environmentId, shell.id), shell]),
    ),
  };
}

describe("buildBotModeData", () => {
  it("says what a resting bot last heard or said, else what it is for, and never its prompt", () => {
    const ada = machineBot("ada", "Ada", "idle");
    const kim = machineBot("kim", "Kim", "idle");
    const max = machineBot("max", "Max", "working");
    const data = buildBotModeData(
      input([
        { ...ada, lastLine: "The build is green." },
        { ...kim, bot: { ...kim.bot, rolePrompt: defaultBotInstructions.research } },
        { ...max, lastLine: "On it." },
        machineBot("zed", "Zed", "idle"),
      ]),
    );
    expect(Object.fromEntries(data.crew.map((bot) => [bot.name, bot.detail]))).toEqual({
      Ada: "The build is green.",
      Kim: "Research",
      Max: "working",
      Zed: "No messages yet",
    });
  });

  it("puts pinned bots first, then those that need you, then by name", () => {
    const bots = [
      machineBot("zed", "Zed", "idle"),
      machineBot("ada", "Ada", "idle"),
      machineBot("max", "Max", "working"),
      machineBot("kim", "Kim", "needs-you"),
      machineBot("far", "Far", "needs-you", away),
    ];
    const data = buildBotModeData(input(bots, { pins: [botPinKey(host, "zed")] }));
    expect(data.crew.map((bot) => [bot.name, bot.activity])).toEqual([
      ["Zed", "idle"],
      ["Kim", "needs-you"],
      ["Max", "working"],
      ["Ada", "idle"],
      ["Far", "offline"],
    ]);
    expect(data.crew.at(-1)).toMatchObject({ online: false, writable: false });
  });

  it("lists a bot's conversations newest first and keeps twelve as recents", () => {
    const { atlas, items, shellByKey } = atlasChats(14);
    const data = buildBotModeData(input([atlas], { items, shellByKey }));
    expect(data.chats).toHaveLength(15);
    expect(data.recents).toHaveLength(12);
    expect(data.recents.slice(0, 2).map((chat) => chat.title)).toEqual(["Topic 13", "Topic 12"]);
    expect(data.recents[0]).toMatchObject({ botName: "Atlas", botKey: botPinKey(host, "atlas") });
  });
});

describe("searchBotMode", () => {
  it("matches names, handles and chat titles, bots before chats", () => {
    const { atlas, items, shellByKey } = atlasChats(2);
    const data = buildBotModeData(
      input([atlas, machineBot("topper", "Rex", "idle")], { items, shellByKey }),
    );
    expect(
      searchBotMode(data, "  TOP ").map((result) => [result.target.kind, result.title]),
    ).toEqual([
      ["bot", "Rex"],
      ["chat", "Topic 1"],
      ["chat", "Topic 0"],
    ]);
    expect(searchBotMode(data, "")).toEqual([]);
  });
});
