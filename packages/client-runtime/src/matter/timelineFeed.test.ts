// oxlint-disable effecttsgo/global-date -- Fixtures are built in local calendar time, as the sections read them.
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import {
  buildTimelineSections,
  effectiveTimelineGrouping,
  firstTimelineRows,
  compactAge,
  isTimelineSectionOpen,
  matterAttentionChats,
  matterAttentionQueue,
  matterRowStatus,
  moveInOrder,
  nextAttentionKey,
  timelineRowDensity,
  tellThreadsApart,
  timelineRaisesHand,
  timelineRowState,
  withDescendantWork,
  withMachinesAway,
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

describe("Timeline groupings", () => {
  const project = (name: string | null) => ({
    projectKey: name === null ? null : `p:${name}`,
    projectName: name,
  });
  const other = { environmentId: EnvironmentId.make("other"), threadId: ThreadId.make("remote") };
  const rows = [
    item("asks", { ...project("Beta"), attention: "needs", needsKind: "approval" }),
    item("pin", { ...project("Alpha"), pinned: true }),
    item("runs", {
      ...project("Alpha"),
      attention: "running",
      runningSince: local(3, 10, 8),
      activityAt: local(3, 9),
    }),
    item("new reply", { ...project("Alpha"), unread: true, activityAt: local(3, 10, 11) }),
    item("in review", {
      ...project("Beta"),
      ref: other,
      pullRequest: { number: 7, state: "open" },
      activityAt: local(3, 4),
    }),
    item("loose", { ...project(null), activityAt: local(3, 10, 10) }),
    item("old", { ...project("Beta"), activityAt: local(1, 4) }),
    item("later", { ...project("Alpha"), snoozed: true }),
    item("archived", { ...project("Alpha"), settled: true, settledAt: local(3, 9) }),
  ];

  it("keeps Needs you and Pinned first and the put-away last, each chat once", () => {
    for (const grouping of ["activity", "project", "status", "machine", "none"] as const) {
      const sections = shape(buildTimelineSections(rows, { ...options, grouping }));
      expect(sections.slice(0, 2)).toEqual([
        ["needs", ["asks"]],
        ["pinned", ["pin"]],
      ]);
      expect(sections.slice(-2)).toEqual([
        ["snoozed", ["later"]],
        ["settled", ["archived"]],
      ]);
      expect(sections.flatMap(([, titles]) => titles).sort()).toEqual(
        rows.map((row) => row.title).sort(),
      );
    }
  });

  const between = (extra: Partial<Parameters<typeof buildTimelineSections>[1]>) =>
    shape(buildTimelineSections(rows, { ...options, ...extra })).slice(2, -2);

  it("files by project, what works first, and by status, machine or not at all", () => {
    expect(between({ grouping: "project" })).toEqual([
      ["project:p:Beta", ["in review", "old"]],
      ["project:p:Alpha", ["runs", "new reply"]],
      ["project:none", ["loose"]],
    ]);
    expect(between({ grouping: "status" })).toEqual([
      ["working", ["runs"]],
      ["unread", ["new reply"]],
      ["review", ["in review"]],
      ["rest", ["loose", "old"]],
    ]);
    expect(between({ grouping: "machine", machineOrder: ["other", "local"] })).toEqual([
      ["machine:other", ["in review"]],
      ["machine:local", ["runs", "new reply", "loose", "old"]],
    ]);
    expect(between({ grouping: "none" })).toEqual([
      ["all", ["new reply", "loose", "runs", "in review", "old"]],
    ]);
    expect(between({ grouping: "none", sort: "name" })).toEqual([
      ["all", ["in review", "loose", "new reply", "old", "runs"]],
    ]);
  });

  it("holds projects still by name or by hand, whatever their chats do", () => {
    const ids = (extra: object) => between({ grouping: "project", ...extra }).map(([id]) => id);
    expect(ids({ projectSort: "name" })).toEqual([
      "project:p:Alpha",
      "project:p:Beta",
      "project:none",
    ]);
    expect(ids({ projectSort: "name", pinnedProjects: new Set(["project:p:Beta"]) })).toEqual([
      "project:p:Beta",
      "project:p:Alpha",
      "project:none",
    ]);
    // A project the order has never seen joins the end.
    expect(
      ids({ projectSort: "manual", projectOrder: ["project:none", "project:p:Beta"] }),
    ).toEqual(["project:none", "project:p:Beta", "project:p:Alpha"]);
  });

  it("moves a project beside another and keeps the place of ones not shown", () => {
    expect(moveInOrder(["a", "hidden", "b"], ["a", "b", "new"], "new", "a", "after")).toEqual([
      "a",
      "new",
      "hidden",
      "b",
    ]);
    expect(moveInOrder(["a", "b"], ["a", "b"], "b", "gone", "before")).toEqual(["a", "b"]);
  });

  it("saves folds per grouping, starting from Activity's for a section both have", () => {
    const [, pinned] = buildTimelineSections(rows, { ...options, grouping: "status" });
    if (pinned === undefined) throw new Error("no Pinned section");
    expect(isTimelineSectionOpen(pinned, {})).toBe(true);
    expect(isTimelineSectionOpen(pinned, { pinned: false })).toBe(false);
    expect(isTimelineSectionOpen(pinned, { pinned: false, [pinned.foldKey]: true })).toBe(true);
  });

  it("falls back to Activity where a grouping has nothing to tell apart", () => {
    const scope = { projectScoped: true, machineCount: 1 };
    expect(effectiveTimelineGrouping("project", scope)).toBe("activity");
    expect(effectiveTimelineGrouping("machine", scope)).toBe("activity");
    expect(effectiveTimelineGrouping("status", scope)).toBe("status");
  });

  it("caps a group without hiding what must stay, and drops history to one line", () => {
    const [a, b, c, d] = ["a", "b", "c", "d"].map((title) => item(title));
    const shown = firstTimelineRows([a!, b!, c!, d!], 2, (row) => row.title === "d");
    expect(shown.map((row) => row.title)).toEqual(["a", "d"]);
    const mixed = { density: "mixed", kind: "all" } as const;
    const old = item("old", { activityAt: local(2, 1) });
    expect(timelineRowDensity(mixed, item("now"), options)).toBe("full");
    expect(timelineRowDensity(mixed, old, options)).toBe("compact");
    expect(timelineRowDensity(mixed, old, { ...options, sort: "name" })).toBe("full");
    const project = { density: "mixed", kind: "project" } as const;
    expect(timelineRowDensity(project, item("bare"), options)).toBe("compact");
    expect(timelineRowDensity(project, item("branched", { branch: "main" }), options)).toBe("full");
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

describe("tellThreadsApart", () => {
  it("names what only that chat has, and nothing for a title of its own", () => {
    const tells = tellThreadsApart(
      [
        item("a", { title: "Fix login", projectName: "Aurora", createdAt: local(3, 9) }),
        item("b", { title: "Fix login", projectName: "Borealis", createdAt: local(3, 10) }),
        item("c", { title: "fix login ", projectName: "Borealis", createdAt: local(3, 11) }),
        item("d", { title: "Alone" }),
      ],
      () => "Studio",
    );
    expect(tells.get("local:a")).toEqual({ kind: "name", name: "Aurora" });
    expect(tells.get("local:b")).toEqual({ kind: "started", at: local(3, 10) });
    expect(tells.get("local:c")).toEqual({ kind: "started", at: local(3, 11) });
    expect(tells.has("local:d")).toBe(false);
  });
});

describe("a run stopped by something it was not allowed to do", () => {
  const shell = {
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingSubagentRequest: null,
    pendingGuestMessageCount: 0,
    runtime: null,
    blockedOnThreadWait: false,
    connectionPhase: undefined,
    remoteWorking: false,
    latestRun: { status: "completed", completedAt: local(3, 10, 11) },
    lastVisitedAt: local(3, 10, 10),
    source: { latestRunPermissionDenied: true },
  } as unknown as Parameters<typeof matterRowStatus>[0];

  it("is told apart from work only the user can finish, until the chat is opened", () => {
    expect(matterRowStatus(shell)).toBe("blocked");
    expect(matterRowStatus({ ...shell, lastVisitedAt: local(3, 10, 12) })).toBe("ready");
    expect(
      matterRowStatus({
        ...shell,
        hasPendingUserInput: true,
        pendingBackgroundTasks: [{ needsUserAction: true }],
      } as unknown as typeof shell),
    ).toBe("action");
  });

  it("raises a hand as an unread failed run does", () => {
    const blocked = { attention: "review", needsKind: "blocked", unread: true } as const;
    const raised = [
      item("unread", blocked),
      item("opened", { ...blocked, unread: false }),
      item("archived", { ...blocked, settled: true }),
      item("snoozed", { ...blocked, snoozed: true }),
    ].filter((entry) => timelineRaisesHand(entry, new Set()));
    expect(raised.map((entry) => entry.title)).toEqual(["unread"]);
    expect(
      timelineRowState(raised[0]!, { childNeedsYou: false, sort: "updated", nowMs: NOW_MS }),
    ).toEqual({
      tone: "needs",
      kind: "blocked",
      age: "1h",
    });
  });
});

describe("a machine out of reach", () => {
  const away = new Set([EnvironmentId.make("studio")]);
  const there = (id: string, overrides: Partial<MatterThreadItem>) =>
    item(id, {
      ref: { environmentId: EnvironmentId.make("studio"), threadId: ThreadId.make(id) },
      ...overrides,
    });

  it("lowers the hands nobody can answer and rests what ran, there only, but shows failures", () => {
    const items = withMachinesAway(
      [
        there("asks", { attention: "needs", needsKind: "approval" }),
        there("decides", { attention: "running", orchestrator: true, decisions: 2 }),
        there("runs", {
          attention: "running",
          runningSince: local(3, 10, 11),
          waitsOnBackground: true,
        }),
        there("failed", { failed: true, unread: true, attention: "review" }),
        there("blocked", { attention: "review", needsKind: "blocked", unread: true }),
        there("quiet", {}),
        item("here", { attention: "needs", needsKind: "input" }),
      ],
      away,
    );
    expect(items.filter((entry) => entry.machineAway).map((entry) => entry.title)).toEqual([
      "asks",
      "decides",
      "runs",
    ]);
    expect(items.some((entry) => entry.attention === "running")).toBe(false);
    expect(
      items.filter((entry) => timelineRaisesHand(entry, new Set())).map((e) => e.title),
    ).toEqual(["failed", "blocked", "here"]);
    expect(matterAttentionQueue(items, { needsChildParents: new Set(), sort: "updated" })).toEqual(
      expect.not.arrayContaining(["local:asks", "local:decides"]),
    );
  });
});
