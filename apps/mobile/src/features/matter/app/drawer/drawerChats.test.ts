import type { MatterThreadItem } from "@t3tools/client-runtime/matter/timeline-feed";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { buildDrawerChats } from "./drawerChats";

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

describe("buildDrawerChats", () => {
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
    expect(keys(buildDrawerChats({ items, nowMs: NOW_MS, pinnedOpen: true }))).toEqual([
      "pinned",
      "pin",
      "recents",
      "needs",
      "running",
      "new",
      "old",
    ]);
  });

  it("keeps a folded Pinned header and drops it when nothing is pinned", () => {
    const pinned = [chat("a", { pinned: true }), chat("b")];
    expect(keys(buildDrawerChats({ items: pinned, nowMs: NOW_MS, pinnedOpen: false }))).toEqual([
      "pinned",
      "recents",
      "b",
    ]);
    expect(keys(buildDrawerChats({ items: [chat("b")], nowMs: NOW_MS, pinnedOpen: true }))).toEqual(
      ["recents", "b"],
    );
  });

  it("marks a chat whose subagent waits on you as needing you", () => {
    const items = [
      chat("parent", { activityAt: hoursAgo(50) }),
      chat("child", { parentKey: "parent", attention: "needs", needsKind: "input" }),
      chat("newer"),
    ];
    const entries = buildDrawerChats({ items, nowMs: NOW_MS, pinnedOpen: true });
    const parent = entries.find((entry) => entry.key === "parent");
    expect(parent?.type === "chat" ? parent.state.tone : null).toBe("needs");
    expect(keys(entries)).toEqual(["recents", "parent", "newer"]);
  });
});
