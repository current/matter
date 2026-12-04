import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadShellFixture } from "../../../test-fixtures";
import { filterCommandPaletteItems } from "../../keyboard/commandPaletteItems";
import {
  matterNeedsYouCount,
  matterNextAttention,
  matterNextAttentionPaletteItem,
} from "./matterAttention";

const environmentId = EnvironmentId.make("environment-1");
const NOW = "2026-06-10T12:00:00.000Z";
const NOW_MS = Date.parse(NOW);
const hoursAgo = (hours: number) => new Date(NOW_MS - hours * 3_600_000).toISOString();
const key = (id: string) => `${environmentId}:${id}`;

function thread(id: string, overrides: Partial<EnvironmentThreadShell> = {}) {
  return makeThreadShellFixture({
    environmentId,
    id: ThreadId.make(id),
    title: id,
    createdAt: hoursAgo(24 * 30),
    latestUserMessageAt: hoursAgo(5),
    ...overrides,
  });
}

/** A finished run the user hasn't opened since. */
const unseen = (completedHoursAgo: number): Partial<EnvironmentThreadShell> => ({
  latestRun: {
    runId: RunId.make("run"),
    status: "completed",
    requestedAt: hoursAgo(completedHoursAgo + 1),
    startedAt: hoursAgo(completedHoursAgo + 1),
    completedAt: hoursAgo(completedHoursAgo),
    assistantMessageId: null,
  },
  lastVisitedAt: hoursAgo(completedHoursAgo + 2),
});

const threads = [
  thread("idle"),
  thread("unseen-old", unseen(3)),
  thread("asks-old", { hasPendingApprovals: true, latestUserMessageAt: hoursAgo(4) }),
  thread("unseen-new", unseen(1)),
  thread("asks-new", { hasPendingApprovals: true, latestUserMessageAt: hoursAgo(2) }),
  thread("snoozed-unseen", { ...unseen(1), snoozedUntil: hoursAgo(-5) }),
];

const visit = (activeId: string | null) =>
  matterNextAttention(threads, activeId === null ? null : key(activeId), NOW);

describe("matterNextAttention", () => {
  it("visits Needs you first, then unseen finished chats, newest first", () => {
    expect(visit(null).next?.threadId).toBe("asks-new");
    expect(visit("asks-new").next?.threadId).toBe("asks-old");
    expect(visit("asks-old").next?.threadId).toBe("unseen-new");
    expect(visit("unseen-new").next?.threadId).toBe("unseen-old");
  });

  it("wraps past the end and starts over from a chat it doesn't queue", () => {
    expect(visit("unseen-old").next?.threadId).toBe("asks-new");
    expect(visit("idle").next?.threadId).toBe("asks-new");
  });

  it("counts every queued chat but the open one, and never offers the open one", () => {
    expect(visit(null).waiting).toBe(4);
    expect(visit("asks-new").waiting).toBe(3);
    const alone = [thread("asks", { hasPendingApprovals: true })];
    expect(matterNextAttention(alone, key("asks"), NOW)).toEqual({
      next: null,
      waiting: 0,
      empty: false,
    });
    expect(matterNextAttention([thread("idle")], null, NOW)).toEqual({
      next: null,
      waiting: 0,
      empty: true,
    });
  });
});

describe("matterNeedsYouCount", () => {
  it("counts the chats waiting on the user, not finished ones nobody has opened", () => {
    expect(matterNeedsYouCount(threads, NOW)).toBe(2);
  });

  it("counts a subagent's request once, as its chat", () => {
    const parent = thread("parent");
    const child = thread("child", {
      hasPendingApprovals: true,
      lineage: {
        rootThreadId: ThreadId.make("parent"),
        parentThreadId: ThreadId.make("parent"),
        relationshipToParent: "subagent",
      },
    });
    expect(matterNeedsYouCount([parent, child], NOW)).toBe(1);
  });
});

describe("matterNextAttentionPaletteItem", () => {
  it("is an action the palette finds by what it does", () => {
    const item = matterNextAttentionPaletteItem(() => {});
    expect(item.kind).toBe("action");
    expect(filterCommandPaletteItems([item], "needs you", []).map((entry) => entry.key)).toEqual([
      "matterNextAttention",
    ]);
    expect(filterCommandPaletteItems([item], ">", []).map((entry) => entry.key)).toEqual([
      "matterNextAttention",
    ]);
  });
});
