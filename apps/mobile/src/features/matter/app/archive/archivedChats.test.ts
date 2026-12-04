import type { MatterThreadItem } from "@t3tools/client-runtime/matter/timeline-feed";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadShellFixture } from "../../../../test-fixtures";
import { buildChatsList } from "../chats/chatsTimeline";
import { archivedPageEntries, hiddenChatEntries } from "./archivedChats";

const environmentId = EnvironmentId.make("env");
const NOW_MS = Date.parse("2026-06-10T12:00:00.000Z");
const hoursAgo = (hours: number) => new Date(NOW_MS - hours * 3_600_000).toISOString();

function chat(key: string, overrides: Partial<MatterThreadItem> = {}): MatterThreadItem {
  return {
    key,
    ref: { environmentId, threadId: ThreadId.make(key) },
    title: key,
    projectKey: null,
    projectName: null,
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
    providerName: null,
    driver: null,
    pullRequest: null,
    parentKey: null,
    createdAt: hoursAgo(48),
    branch: null,
    worktreePath: null,
    ...overrides,
  };
}

describe("archivedPageEntries", () => {
  it("takes Archived's rows at full strength, with its Show more row and total", () => {
    const entries = buildChatsList({
      items: [
        chat("open"),
        chat("old", { settled: true, settledAt: hoursAgo(30) }),
        chat("new", { settled: true, settledAt: hoursAgo(2) }),
        chat("older", { settled: true, settledAt: hoursAgo(50) }),
      ],
      nowMs: NOW_MS,
      folds: { settled: true },
      archived: { limit: 2, total: 7 },
    });
    const { rows, count } = archivedPageEntries(entries);
    expect(rows.map((row) => row.key)).toEqual(["new", "old", "more:settled"]);
    expect(rows.every((row) => row.type === "more" || !row.item.settled)).toBe(true);
    expect(count).toBe(7);
  });

  it("is empty when nothing is archived", () => {
    const entries = buildChatsList({ items: [chat("open")], nowMs: NOW_MS, folds: {} });
    expect(archivedPageEntries(entries)).toEqual({ rows: [], count: 0 });
  });
});

describe("hiddenChatEntries", () => {
  const thread = (id: string, archivedAt: string | null, parent: string | null = null) =>
    makeThreadShellFixture({
      environmentId,
      id: ThreadId.make(id),
      title: id,
      createdAt: hoursAgo(24 * 30),
      archivedAt,
      lineage: {
        rootThreadId: ThreadId.make(parent ?? id),
        parentThreadId: parent === null ? null : ThreadId.make(parent),
        relationshipToParent: parent === null ? null : "subagent",
      },
    });

  it("lists hidden top-level chats, most recently hidden first, aged from when they were hidden", () => {
    const entries = hiddenChatEntries({
      threads: [
        thread("live", null),
        thread("hidden-long-ago", hoursAgo(24 * 3)),
        thread("hidden-now", hoursAgo(2)),
        thread("hidden-child", hoursAgo(1), "hidden-now"),
      ],
      projectNameByKey: new Map(),
      nowMs: NOW_MS,
    });
    expect(entries.map((entry) => entry.item.title)).toEqual(["hidden-now", "hidden-long-ago"]);
    expect(entries.map((entry) => entry.state)).toEqual([
      { tone: "idle", age: "2h" },
      { tone: "idle", age: "3d" },
    ]);
    expect(entries.map((entry) => entry.last)).toEqual([false, true]);
  });

  it("draws a chat that is also archived on one line at full strength", () => {
    const hidden = {
      ...thread("hidden-archived", hoursAgo(2)),
      settledOverride: "settled" as const,
      settledAt: hoursAgo(3),
    };
    const [entry] = hiddenChatEntries({
      threads: [hidden],
      projectNameByKey: new Map(),
      nowMs: NOW_MS,
    });
    expect(entry?.item.settled).toBe(false);
    expect(entry?.compact).toBe(true);
  });
});
