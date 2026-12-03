import type { MatterThreadItem } from "@t3tools/client-runtime/matter/timeline-feed";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { buildChatsList, parentsWaitingOnChildren, searchChats } from "./chatsTimeline";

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

describe("parentsWaitingOnChildren", () => {
  it("lifts every ancestor of a subagent that needs you", () => {
    const items = [
      chat("root"),
      chat("child", { parentKey: "root" }),
      chat("grandchild", { parentKey: "child", attention: "needs", needsKind: "approval" }),
      chat("other"),
    ];
    expect([...parentsWaitingOnChildren(items)].sort()).toEqual(["child", "root"]);
  });

  it("stops at a parent loop", () => {
    const items = [
      chat("a", { parentKey: "b" }),
      chat("b", { parentKey: "a", attention: "needs", needsKind: "approval" }),
    ];
    expect([...parentsWaitingOnChildren(items)]).toEqual(["a"]);
  });
});

describe("buildChatsList", () => {
  it("lists only top-level chats, a parent waiting on its subagent under Needs you", () => {
    const entries = buildChatsList({
      items: [
        chat("parent"),
        chat("sub", { parentKey: "parent", attention: "needs", needsKind: "input" }),
        chat("quiet", { activityAt: hoursAgo(2) }),
      ],
      nowMs: NOW_MS,
      folds: {},
    });
    const chats = entries.filter((entry) => entry.type === "chat");
    expect(chats.map((entry) => entry.key)).not.toContain("sub");
    expect(entries[0]).toMatchObject({ type: "section", section: { kind: "needs" } });
    expect(entries[1]).toMatchObject({ type: "chat", key: "parent" });
  });

  it("draws no separator under a section's last chat", () => {
    const entries = buildChatsList({
      items: [chat("a"), chat("b", { activityAt: hoursAgo(2) })],
      nowMs: NOW_MS,
      folds: {},
    });
    const chats = entries.flatMap((entry) => (entry.type === "chat" ? [entry] : []));
    expect(chats.map((entry) => entry.last)).toEqual([false, true]);
  });

  it("keeps a folded section's header, flagging an unread chat inside", () => {
    const open = buildChatsList({
      items: [chat("a", { unread: true })],
      nowMs: NOW_MS,
      folds: {},
    });
    const section = open.find((entry) => entry.type === "section");
    if (section?.type !== "section") throw new Error("expected a section");
    const folded = buildChatsList({
      items: [chat("a", { unread: true })],
      nowMs: NOW_MS,
      folds: { [section.section.id]: false },
    });
    expect(folded).toEqual([
      expect.objectContaining({ type: "section", open: false, hiddenUnread: true }),
    ]);
  });

  it("pages Archived: shows its limit, counts the unloaded ones, and ends in a more row", () => {
    const archived = ["a", "b", "c"].map((key, index) =>
      chat(key, { settled: true, settledAt: hoursAgo(index + 1), activityAt: hoursAgo(index + 1) }),
    );
    const settledId = buildChatsList({ items: archived, nowMs: NOW_MS, folds: {} }).find(
      (entry) => entry.type === "section",
    );
    if (settledId?.type !== "section") throw new Error("expected a section");
    const entries = buildChatsList({
      items: archived,
      nowMs: NOW_MS,
      folds: { [settledId.section.id]: true },
      archived: { limit: 2, total: 10 },
    });
    expect(entries.map((entry) => entry.type)).toEqual(["section", "chat", "chat", "more"]);
    expect(entries[0]).toMatchObject({ count: 10 });
    expect(entries[3]).toMatchObject({ hidden: 8 });
    expect(entries[2]).toMatchObject({ last: false });
  });

  it("names provider, project and branch on line two", () => {
    const [, row] = buildChatsList({
      items: [chat("a", { branch: "t3/fix-login" })],
      nowMs: NOW_MS,
      folds: {},
    });
    expect(row).toMatchObject({ type: "chat" });
    if (row?.type !== "chat") return;
    expect(row.detail.startsWith("Claude · matter · ")).toBe(true);
  });
});

describe("searchChats", () => {
  const items = [
    chat("Fix login", { projectName: "web", branch: "t3/login", activityAt: hoursAgo(3) }),
    chat("Login copy", { projectName: "marketing", activityAt: hoursAgo(1) }),
    chat("Sub login", { parentKey: "Fix login" }),
  ];

  it("matches every word across title, project and branch, newest first", () => {
    expect(searchChats(items, "login").map((item) => item.key)).toEqual([
      "Login copy",
      "Fix login",
    ]);
    expect(searchChats(items, "web LOGIN").map((item) => item.key)).toEqual(["Fix login"]);
    expect(searchChats(items, "login nothing")).toEqual([]);
  });

  it("returns every top-level chat for an empty query", () => {
    expect(searchChats(items, "  ")).toHaveLength(2);
  });
});
