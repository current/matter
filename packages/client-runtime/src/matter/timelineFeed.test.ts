// oxlint-disable effecttsgo/global-date -- Fixtures are built in local calendar time, as the sections read them.
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  buildTimelineSections,
  compactAge,
  isTimelineSectionOpen,
  matterAttentionChats,
  matterAttentionQueue,
  nextAttentionKey,
  timelineRowState,
  withDescendantWork,
  withOrchestratorAsks,
  workingDescendantSince,
  type MatterThreadItem,
} from "./timelineFeed.ts";

// Sections follow local calendar days, so fixtures are built in local time. "Now" is noon on
// 10 March 2026.
const local = (month: number, day: number, hour = 9, year = 2026) =>
  new Date(year, month - 1, day, hour).toISOString();
const NOW_MS = Date.parse(local(3, 10, 12));
const environmentId = EnvironmentId.make("local");

function item(id: string, overrides: Partial<MatterThreadItem> = {}): MatterThreadItem {
  return {
    key: `local:${id}`,
    ref: { environmentId, threadId: ThreadId.make(id) },
    title: id,
    projectKey: "local:matter",
    projectName: "Matter",
    attention: "idle",
    needsKind: null,
    failed: false,
    unread: false,
    pinned: false,
    settled: false,
    snoozed: false,
    activityAt: local(3, 10, 11),
    runningSince: null,
    waitsOnBackground: false,
    providerName: null,
    driver: null,
    pullRequest: null,
    parentKey: null,
    createdAt: local(1, 5, 9, 2025),
    branch: null,
    worktreePath: null,
    ...overrides,
  };
}

const options = { nowMs: NOW_MS, sort: "updated", projectFilter: null, filter: "all" } as const;
const shape = (sections: ReturnType<typeof buildTimelineSections>) =>
  sections.map((section) => [section.id, section.items.map((entry) => entry.title)]);

describe("buildTimelineSections", () => {
  it("orders state first, then days, months and the put-away tail", () => {
    const sections = buildTimelineSections(
      [
        item("archived", { settled: true, settledAt: local(3, 9) }),
        item("snoozed", { snoozed: true }),
        item("february", { activityAt: local(2, 1) }),
        item("last week", { activityAt: local(3, 5) }),
        item("yesterday", { activityAt: local(3, 9) }),
        item("today"),
        item("running", { attention: "running", runningSince: local(3, 10, 11) }),
        item("pinned", { pinned: true }),
        item("asks", { attention: "needs", needsKind: "approval" }),
        item("failed unread", { failed: true, unread: true }),
        // A bot's chat is listed by its Crew row, never as a thread.
        item("matter-bot-rex", { attention: "needs", needsKind: "approval", botId: "rex" }),
      ],
      options,
    );
    expect(shape(sections)).toEqual([
      ["needs", ["asks", "failed unread"]],
      ["pinned", ["pinned"]],
      ["working", ["running"]],
      ["today", ["today"]],
      ["yesterday", ["yesterday"]],
      ["week", ["last week"]],
      ["2026-02", ["february"]],
      ["snoozed", ["snoozed"]],
      ["settled", ["archived"]],
    ]);
    expect(sections.find((section) => section.id === "week")?.density).toBe("compact");
  });

  it("lists the newest run first under Active", () => {
    const sections = buildTimelineSections(
      [
        item("older run", { attention: "running", runningSince: local(3, 10, 8) }),
        item("newer run", { attention: "running", runningSince: local(3, 10, 11) }),
      ],
      options,
    );
    expect(shape(sections)).toEqual([["working", ["newer run", "older run"]]]);
  });

  it("keeps Pinned in its pin order, so a drag there sticks", () => {
    const sections = buildTimelineSections(
      [
        item("newest pin", { pinned: true, createdAt: local(3, 9) }),
        item("second", { pinned: true, pinOrderKey: "n" }),
        item("first", { pinned: true, pinOrderKey: "f", activityAt: local(2, 1) }),
      ],
      options,
    );
    expect(shape(sections)).toEqual([["pinned", ["first", "second", "newest pin"]]]);
  });

  it("drops a read failure back to its day", () => {
    expect(shape(buildTimelineSections([item("failed", { failed: true })], options))).toEqual([
      ["today", ["failed"]],
    ]);
  });

  it("keeps generic item fields on the rows it returns", () => {
    const rows = [{ ...item("today"), extra: 1 }];
    expect(buildTimelineSections(rows, options)[0]?.items[0]?.extra).toBe(1);
  });
});

describe("matterAttentionQueue", () => {
  it("visits the Needs you section in its order, then unseen finished chats, newest first", () => {
    const rows = [
      item("old-done", { attention: "review", unread: true, activityAt: local(3, 8) }),
      item("approval", { attention: "needs", needsKind: "approval", activityAt: local(3, 9) }),
      item("new-done", { attention: "review", unread: true, activityAt: local(3, 10, 10) }),
      item("parent", { activityAt: local(3, 10, 8) }),
      item("failed", { attention: "review", failed: true, unread: true, activityAt: local(3, 7) }),
      item("seen", { attention: "review", unread: false }),
      item("running", { attention: "running", unread: true }),
      item("settled-done", { attention: "review", unread: true, settled: true }),
      item("snoozed-done", { attention: "review", unread: true, snoozed: true }),
    ];
    const needsChildParents = new Set(["local:parent"]);
    const queue = matterAttentionQueue(rows, { needsChildParents, sort: "updated" });
    const [needsSection] = buildTimelineSections(rows, { ...options, needsChildParents });

    expect(queue).toEqual([
      "local:parent",
      "local:approval",
      "local:failed",
      "local:new-done",
      "local:old-done",
    ]);
    expect(needsSection?.items.map((entry) => entry.key)).toEqual(queue.slice(0, 3));
  });
});

describe("matterAttentionChats", () => {
  it("queues a bot's conversations as the chat its page opens, once each", () => {
    const rows = [
      item("matter-bot-rex", { botId: "rex", activityAt: local(3, 10, 8) }),
      item("matter-discussion-room-rex", {
        attention: "needs",
        needsKind: "input",
        botId: "rex",
        activityAt: local(3, 10, 10),
      }),
      item("matter-topic-plans", { botId: "rex", activityAt: local(3, 10, 9) }),
      item("topic-helper", {
        attention: "needs",
        needsKind: "approval",
        botId: "rex",
        parentKey: "local:matter-topic-plans",
        activityAt: local(3, 10, 7),
      }),
      item("asks", { attention: "needs", needsKind: "approval", activityAt: local(3, 10, 6) }),
      item("main-helper", {
        attention: "needs",
        needsKind: "approval",
        botId: "rex",
        parentKey: "local:matter-bot-rex",
        activityAt: local(3, 10, 5),
      }),
    ];
    const needsChildParents = new Set(["local:matter-topic-plans", "local:matter-bot-rex"]);
    const chats = matterAttentionChats(new Map(rows.map((row) => [row.key, row])), {
      needsChildParents,
      sort: "updated",
    });

    // The room delivery and Main's helper open on Main; the topic's helper opens the topic.
    expect(chats.map((chat) => [chat.key, chat.item.title, chat.botId])).toEqual([
      ["local:matter-bot-rex", "matter-discussion-room-rex", "rex"],
      ["local:matter-topic-plans", "matter-topic-plans", "rex"],
      ["local:asks", "asks", null],
    ]);
  });
});

describe("nextAttentionKey", () => {
  const queue = ["local:a", "local:b", "local:c"];

  it("moves to the next chat and wraps around", () => {
    expect(nextAttentionKey(queue, "local:a")).toBe("local:b");
    expect(nextAttentionKey(queue, "local:c")).toBe("local:a");
  });

  it("starts at the first chat when the open one isn't queued", () => {
    expect(nextAttentionKey(queue, "local:other")).toBe("local:a");
    expect(nextAttentionKey(queue, null)).toBe("local:a");
  });

  it("has nowhere to go when nothing is queued", () => {
    expect(nextAttentionKey([], "local:a")).toBeNull();
  });
});

describe("isTimelineSectionOpen", () => {
  it("prefers the saved fold, else the section's default, and never folds Needs you", () => {
    const [needs, settled] = buildTimelineSections(
      [item("asks", { attention: "needs" }), item("archived", { settled: true })],
      options,
    );
    expect(isTimelineSectionOpen(needs!, { needs: false })).toBe(true);
    expect(isTimelineSectionOpen(settled!, {})).toBe(false);
    expect(isTimelineSectionOpen(settled!, { settled: true })).toBe(true);
  });
});

describe("timelineRowState", () => {
  const state = (entry: MatterThreadItem, childNeedsYou = false) =>
    timelineRowState(entry, { childNeedsYou, sort: "updated", nowMs: NOW_MS });

  it("names what the row waits on, or how long it has run", () => {
    expect(state(item("a", { attention: "needs", needsKind: "input" }))).toEqual({
      tone: "needs",
      kind: "input",
      age: "1h",
    });
    expect(state(item("b"), true)).toMatchObject({ tone: "needs", kind: "subagent" });
    expect(
      state(item("c", { attention: "running", runningSince: local(3, 10, 11, 2026) })),
    ).toEqual({ tone: "running", elapsed: "1h" });
    expect(
      state(item("d", { attention: "running", waitsOnBackground: true, runningSince: null })),
    ).toEqual({ tone: "background", elapsed: "1h" });
    expect(state(item("e", { failed: true }))).toEqual({ tone: "failed", age: "1h" });
    expect(state(item("f"))).toEqual({ tone: "idle", age: "1h" });
  });
});

describe("Orchestrate decisions", () => {
  const summaries = new Map([
    ["local:lead", { openAsks: 3, waitingOnUser: 2 }],
    ["local:quiet", { openAsks: 2, waitingOnUser: 0 }],
  ]);
  const items = withOrchestratorAsks(
    [
      item("lead", { attention: "running", runningSince: local(3, 10, 11) }),
      item("quiet", { attention: "running", runningSince: local(3, 10, 11) }),
      item("plain"),
    ],
    summaries,
  );

  it("marks Orchestrate threads and files a waiting decision under Needs you while it runs", () => {
    expect(items.map((entry) => [entry.title, entry.orchestrator, entry.decisions])).toEqual([
      ["lead", true, 2],
      ["quiet", true, 0],
      ["plain", undefined, undefined],
    ]);
    expect(shape(buildTimelineSections(items, options))).toEqual([
      ["needs", ["lead"]],
      ["working", ["quiet"]],
      ["today", ["plain"]],
    ]);
    expect(matterAttentionQueue(items, { needsChildParents: new Set(), sort: "updated" })).toEqual([
      "local:lead",
    ]);
  });

  it("says how many decisions wait, unless a real request or an unread failure wins", () => {
    const state = (entry: MatterThreadItem, childNeedsYou = false) =>
      timelineRowState(entry, { childNeedsYou, sort: "updated", nowMs: NOW_MS });
    expect(state(items[0]!)).toEqual({ tone: "needs", kind: "decision", age: "1h", count: 2 });
    expect(state(items[1]!)).toMatchObject({ tone: "running" });
    expect(state({ ...items[0]!, attention: "needs", needsKind: "approval" })).toMatchObject({
      kind: "approval",
    });
    expect(state(items[0]!, true)).toMatchObject({ kind: "subagent" });
    expect(state({ ...items[0]!, attention: "review", failed: true, unread: true })).toMatchObject({
      tone: "failed",
    });
  });
});

describe("withDescendantWork", () => {
  it("shows every ancestor of a running subagent as running since its earliest start", () => {
    const items = [
      item("parent"),
      item("child", { parentKey: "local:parent" }),
      item("grandchild", {
        parentKey: "local:child",
        attention: "running",
        runningSince: local(3, 10, 10),
      }),
      item("asks", { attention: "needs" }),
      item("asks child", {
        parentKey: "local:asks",
        attention: "running",
        runningSince: local(3, 10, 10),
      }),
    ];
    const result = withDescendantWork(items, workingDescendantSince(items));
    expect(result.map((entry) => [entry.title, entry.attention, entry.runningSince])).toEqual([
      ["parent", "running", local(3, 10, 10)],
      ["child", "running", local(3, 10, 10)],
      ["grandchild", "running", local(3, 10, 10)],
      ["asks", "needs", null],
      ["asks child", "running", local(3, 10, 10)],
    ]);
  });
});

describe("compactAge", () => {
  it("keeps one short shape", () => {
    expect(compactAge(new Date(NOW_MS - 30_000).toISOString(), NOW_MS)).toBe("1m");
    expect(compactAge(new Date(NOW_MS - 3 * 86_400_000).toISOString(), NOW_MS)).toBe("3d");
    expect(compactAge("nope", NOW_MS)).toBe("");
  });
});
