import type { MatterThreadItem } from "@t3tools/client-runtime/matter/timeline-feed";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { ChatPreviewShell } from "./chatPreview";
import { buildDrawerChats, PINNED_FOLD, projectFold } from "./drawerChats";

const NOW_MS = Date.parse("2026-06-10T12:00:00.000Z");
const hoursAgo = (hours: number) => new Date(NOW_MS - hours * 3_600_000).toISOString();

function chat(key: string, overrides: Partial<MatterThreadItem> = {}): MatterThreadItem {
  return {
    key,
    ref: { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make(key) },
    title: key,
    projectKey: "env:project",
    projectName: "matter",
    attention: "idle",
    needsKind: null,
    failed: false,
    unread: false,
    pinned: false,
    settled: false,
    snoozed: false,
    activityAt: hoursAgo(1),
    runningSince: null,
    waitsOnBackground: false,
    providerName: "Claude",
    driver: null,
    pullRequest: null,
    parentKey: null,
    createdAt: hoursAgo(48),
    branch: null,
    worktreePath: null,
    ...overrides,
  };
}

const keys = (entries: ReturnType<typeof buildDrawerChats>) => entries.map((entry) => entry.key);

describe("buildDrawerChats by project", () => {
  it("lists Pinned, then Recents with needs-you and running chats first, leaving out put-away chats", () => {
    const items = [
      chat("old", { activityAt: hoursAgo(24 * 90) }),
      chat("new"),
      chat("pin", { pinned: true }),
      chat("running", { attention: "running", activityAt: hoursAgo(5) }),
      chat("needs", { attention: "needs", needsKind: "approval", activityAt: hoursAgo(30) }),
      chat("snoozed", { snoozed: true }),
      chat("archived", { settled: true }),
      chat("child", { parentKey: "new" }),
    ];
    expect(
      keys(buildDrawerChats({ items, nowMs: NOW_MS, folds: {}, grouping: "project" })),
    ).toEqual(["pinned", "pin", "project:env:project", "needs", "running", "new", "old"]);
  });

  it("keeps a folded Pinned header and drops it when nothing is pinned", () => {
    const pinned = [chat("a", { pinned: true }), chat("b")];
    expect(
      keys(
        buildDrawerChats({
          items: pinned,
          nowMs: NOW_MS,
          folds: { [PINNED_FOLD]: false },
          grouping: "project",
        }),
      ),
    ).toEqual(["pinned", "recents", "b"]);
    expect(
      keys(buildDrawerChats({ items: [chat("b")], nowMs: NOW_MS, folds: {}, grouping: "project" })),
    ).toEqual(["recents", "b"]);
  });

  it("marks a chat whose subagent waits on you as needing you", () => {
    const items = [
      chat("parent", { activityAt: hoursAgo(50) }),
      chat("child", { parentKey: "parent", attention: "needs", needsKind: "input" }),
      chat("newer"),
    ];
    const entries = buildDrawerChats({ items, nowMs: NOW_MS, folds: {}, grouping: "project" });
    const parent = entries.find((entry) => entry.key === "parent");
    expect(parent?.type === "chat" ? parent.state.tone : null).toBe("needs");
    expect(keys(entries)).toEqual(["project:env:project", "parent", "child", "newer"]);
  });

  it("nests a chat's working or waiting subagents under it, at any depth, never finished ones", () => {
    const items = [
      chat("parent"),
      chat("done", { parentKey: "parent" }),
      chat("runs", { parentKey: "parent", attention: "running", runningSince: hoursAgo(2) }),
      chat("asks", { parentKey: "runs", attention: "needs", needsKind: "input" }),
    ];
    const entries = buildDrawerChats({ items, nowMs: NOW_MS, folds: {}, grouping: "project" });
    expect(keys(entries)).toEqual(["recents", "parent", "asks", "runs"]);
    const nested = entries.filter((entry) => entry.type === "chat" && entry.nested);
    expect(nested.map((entry) => entry.key)).toEqual(["asks", "runs"]);
  });

  it("files Recents under their projects once two share one, each led by its most pressing chat", () => {
    const items = [
      chat("t3-old", { projectKey: "env:t3", projectName: "t3code", activityAt: hoursAgo(3) }),
      chat("matter-new", { branch: "t3/fix-sidebar", activityAt: hoursAgo(2) }),
      chat("t3-running", {
        projectKey: "env:t3",
        projectName: "t3code",
        attention: "running",
        activityAt: hoursAgo(9),
      }),
      chat("loose", { projectKey: null, projectName: null, activityAt: hoursAgo(1) }),
    ];
    const entries = buildDrawerChats({ items, nowMs: NOW_MS, folds: {}, grouping: "project" });
    expect(keys(entries)).toEqual([
      "project:env:t3",
      "t3-running",
      "t3-old",
      "loose",
      "matter-new",
    ]);
    const header = entries[0];
    expect(header?.type === "project" ? header.name : null).toBe("t3code");
    const grouped = entries.find((entry) => entry.key === "t3-old");
    expect(grouped?.type === "chat" ? grouped.grouped : null).toBe(true);
    const single = entries.find((entry) => entry.key === "matter-new");
    expect(single?.type === "chat" ? single.grouped : null).toBe(false);
  });

  it("heads chats outside any project only once two of them are filed", () => {
    const items = [
      chat("a", { activityAt: hoursAgo(1) }),
      chat("b", { activityAt: hoursAgo(2) }),
      chat("x", { projectKey: null, projectName: null, activityAt: hoursAgo(3) }),
      chat("y", { projectKey: null, projectName: null, activityAt: hoursAgo(4) }),
    ];
    const entries = buildDrawerChats({ items, nowMs: NOW_MS, folds: {}, grouping: "project" });
    expect(keys(entries)).toEqual(["project:env:project", "a", "b", "project:none", "x", "y"]);
    const none = entries[3];
    expect(none?.type === "project" ? none.name : "named").toBeNull();
  });

  it("keeps the Recents header over a lone chat that leads filed Recents", () => {
    const items = [
      chat("x", { projectKey: "env:t3", projectName: "t3code", activityAt: hoursAgo(1) }),
      chat("a", { activityAt: hoursAgo(2) }),
      chat("b", { activityAt: hoursAgo(3) }),
    ];
    const entries = buildDrawerChats({ items, nowMs: NOW_MS, folds: {}, grouping: "project" });
    expect(keys(entries)).toEqual(["recents", "x", "project:env:project", "a", "b"]);
  });

  it("folds one project's chats away and keeps a project's only chat flat, naming its project", () => {
    const items = [
      chat("a", { activityAt: hoursAgo(1) }),
      chat("b", { activityAt: hoursAgo(2) }),
      chat("c", { projectKey: "env:t3", projectName: "t3code", activityAt: hoursAgo(3) }),
    ];
    expect(
      keys(
        buildDrawerChats({
          items,
          nowMs: NOW_MS,
          folds: { [projectFold("env:project")]: false },
          grouping: "project",
        }),
      ),
    ).toEqual(["project:env:project", "c"]);
    const flat = buildDrawerChats({
      items: [items[0]!, items[2]!],
      nowMs: NOW_MS,
      folds: {},
      grouping: "project",
    });
    expect(keys(flat)).toEqual(["recents", "a", "c"]);
    const row = flat[1];
    expect(row?.type === "chat" ? row.grouped : null).toBe(false);
  });
});

describe("buildDrawerChats by activity", () => {
  it("files chats in the Mac Timeline's sections, older ones under a folded Earlier", () => {
    const items = [
      chat("month", { activityAt: hoursAgo(24 * 20) }),
      chat("old", { activityAt: hoursAgo(24 * 90) }),
      chat("week", { activityAt: hoursAgo(24 * 4) }),
      chat("new"),
      chat("pin", { pinned: true }),
      chat("running", { attention: "running", runningSince: hoursAgo(1), activityAt: hoursAgo(5) }),
      chat("needs", { attention: "needs", needsKind: "approval", activityAt: hoursAgo(30) }),
      chat("snoozed", { snoozed: true }),
      chat("archived", { settled: true }),
    ];
    const entries = buildDrawerChats({ items, nowMs: NOW_MS, folds: {} });
    expect(keys(entries)).toEqual([
      "needs",
      "needs",
      "pinned",
      "pin",
      "working",
      "running",
      "today",
      "new",
      "week",
      "week",
      "earlier",
    ]);
    const header = entries[0];
    expect(header?.type === "section" ? [header.kind, header.open] : null).toEqual(["needs", null]);
    expect(entries.every((entry) => entry.type !== "chat" || !entry.grouped)).toBe(true);
    // VoiceOver still says Pinned for a pinned row filed by activity.
    const pinnedRows = entries.filter((entry) => entry.type === "chat" && entry.pinned);
    expect(pinnedRows.map((entry) => entry.key)).toEqual(["pin"]);
    const opened = buildDrawerChats({
      items,
      nowMs: NOW_MS,
      folds: { earlier: true, today: false },
    });
    expect(keys(opened).slice(-6)).toEqual(["today", "week", "week", "earlier", "month", "old"]);
  });

  it("nests a chat's working subagents under its row in its section", () => {
    // The shared items already lift a parent whose subagent runs to running.
    const items = [
      chat("parent", { attention: "running", runningSince: hoursAgo(2) }),
      chat("runs", { parentKey: "parent", attention: "running", runningSince: hoursAgo(2) }),
    ];
    expect(keys(buildDrawerChats({ items, nowMs: NOW_MS, folds: {} }))).toEqual([
      "working",
      "parent",
      "runs",
    ]);
  });
});

describe("drawer previews", () => {
  it("shows a read reply only while it ended the latest run", () => {
    const shell = (runId: string) =>
      ({
        latestRun: { runId, status: "completed" },
        runtime: null,
        hasActionableProposedPlan: false,
        pendingBackgroundTasks: [],
      }) as unknown as ChatPreviewShell;
    const items = [chat("a", { activityAt: hoursAgo(1) }), chat("b", { activityAt: hoursAgo(30) })];
    const entries = buildDrawerChats({
      items,
      nowMs: NOW_MS,
      folds: {},
      shells: new Map([
        ["a", shell("run-2")],
        ["b", shell("run-9")],
      ]),
      replies: new Map([
        ["a", { runId: "run-2", text: "Added clamp next to sum." }],
        ["b", { runId: "run-8", text: "An older answer." }],
      ]),
    });
    const chats = entries.flatMap((entry) => (entry.type === "chat" ? [entry] : []));
    expect(chats.map((entry) => entry.preview)).toEqual([
      { kind: "reply", text: "Added clamp next to sum." },
      { kind: "none" },
    ]);
  });
});
