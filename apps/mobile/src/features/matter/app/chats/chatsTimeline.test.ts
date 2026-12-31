import { chatRowTime } from "./chatRowTime";
import type { MatterThreadItem } from "@t3tools/client-runtime/matter/timeline-feed";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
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

  it("tells chats of one title apart by project, else machine, provider or start, never the branch", () => {
    const tells = (first: Partial<MatterThreadItem>, second: Partial<MatterThreadItem>) =>
      buildChatsList({
        items: [
          chat("a", { title: "Review", branch: "t3/one", ...first }),
          chat("b", { title: "Review", branch: "t3/two", activityAt: hoursAgo(2), ...second }),
          chat("c", { activityAt: hoursAgo(3) }),
        ],
        nowMs: NOW_MS,
        folds: "open",
      }).flatMap((entry) => (entry.type === "chat" ? [entry.tell] : []));
    expect(tells({}, { projectName: "web" })).toEqual([
      { kind: "name", name: "matter" },
      { kind: "name", name: "web" },
      null,
    ]);
    expect(tells({}, { providerName: "Codex" })).toEqual([
      { kind: "name", name: "Claude" },
      { kind: "name", name: "Codex" },
      null,
    ]);
    expect(tells({ createdAt: hoursAgo(1) }, {})).toMatchObject([
      { kind: "started", at: hoursAgo(1) },
      { kind: "started", at: hoursAgo(48), today: false },
      null,
    ]);
  });

  it("says since when a running chat has sent nothing in place of its elapsed time", () => {
    const [row] = buildChatsList({
      items: [chat("a", { attention: "running", runningSince: hoursAgo(3) })],
      nowMs: NOW_MS,
      folds: "open",
      sources: { quietSince: new Map([["a", hoursAgo(1)]]) },
    }).filter((entry) => entry.type === "chat");
    expect(row).toMatchObject({
      preview: { kind: "quiet" },
      time: { kind: "elapsed", text: "1h" },
    });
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

describe("chatRowTime", () => {
  const now = new Date(2026, 5, 10, 15, 0).getTime();
  const at = (...parts: [number, number, number]) =>
    new Date(2026, parts[0], parts[1], parts[2]).toISOString();

  it("dates today by the clock, then Yesterday, the weekday and the date", () => {
    expect(chatRowTime(at(5, 10, 1), now)?.kind).toBe("time");
    expect(chatRowTime(at(5, 9, 23), now)?.kind).toBe("yesterday");
    expect(chatRowTime(at(5, 4, 12), now)?.kind).toBe("weekday");
    expect(chatRowTime(at(5, 3, 12), now)?.kind).toBe("date");
    expect(chatRowTime("not a date", now)).toBeNull();
  });
});
