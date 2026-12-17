import type { MatterThreadItem } from "@t3tools/client-runtime/matter/timeline-feed";
import { describe, expect, it } from "vite-plus/test";

import { buildHomeList, homeAccountSymbol, homeBotItems, homeRowDay } from "./homeList";

function item(overrides: Partial<MatterThreadItem> & { readonly threadId: string }) {
  const { threadId, ...rest } = overrides;
  return {
    key: `env:${threadId}`,
    ref: { environmentId: "env", threadId },
    title: threadId,
    projectKey: "env:project",
    projectName: "Project",
    attention: "idle",
    needsKind: null,
    failed: false,
    unread: false,
    pinned: false,
    settled: false,
    snoozed: false,
    activityAt: "2026-12-16T10:00:00.000Z",
    runningSince: null,
    waitsOnBackground: false,
    providerName: null,
    driver: null,
    pullRequest: null,
    parentKey: null,
    createdAt: "2026-12-01T10:00:00.000Z",
    branch: null,
    worktreePath: null,
    botId: null,
    ...rest,
  } as MatterThreadItem;
}

const rex = { key: "bot:env:rex", botId: "rex", environmentId: "env", name: "Rex" };

describe("homeBotItems", () => {
  it("lists a bot once, as itself, from its conversations", () => {
    const rows = homeBotItems(
      [
        item({ threadId: "matter-bot-rex", botId: "rex" }),
        item({
          threadId: "topic",
          botId: "rex",
          unread: true,
          activityAt: "2026-12-16T12:00:00.000Z",
        }),
        item({ threadId: "chat" }),
      ],
      [rex],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      key: "bot:env:rex",
      title: "Rex",
      ref: { threadId: "matter-bot-rex" },
      botId: null,
      projectKey: null,
      unread: true,
      activityAt: "2026-12-16T12:00:00.000Z",
    });
  });

  it("needs you while any conversation waits on you", () => {
    const [row] = homeBotItems(
      [
        item({ threadId: "matter-bot-rex", botId: "rex", attention: "running" }),
        item({ threadId: "topic", botId: "rex", attention: "needs", needsKind: "approval" }),
      ],
      [rex],
    );
    expect(row).toMatchObject({ attention: "needs", needsKind: "approval" });
  });

  it("leaves out a bot with nothing loaded and another machine's bot of the same id", () => {
    expect(
      homeBotItems(
        [
          item({
            threadId: "matter-bot-rex",
            botId: "rex",
            ref: { environmentId: "other" } as never,
          }),
        ],
        [rex],
      ),
    ).toEqual([]);
  });
});

describe("homeRowDay", () => {
  const now = new Date(2026, 11, 16, 15, 0).getTime();
  it("dates rows as Messages does", () => {
    expect(homeRowDay(new Date(2026, 11, 16, 0, 5).toISOString(), now)).toBe("today");
    expect(homeRowDay(new Date(2026, 11, 15, 23, 55).toISOString(), now)).toBe("yesterday");
    expect(homeRowDay(new Date(2026, 11, 10, 9, 0).toISOString(), now)).toBe("week");
    expect(homeRowDay(new Date(2026, 11, 9, 9, 0).toISOString(), now)).toBe("year");
    expect(homeRowDay(new Date(2025, 11, 20, 9, 0).toISOString(), now)).toBe("older");
  });
});

describe("buildHomeList", () => {
  const nowMs = Date.parse("2026-12-16T15:00:00.000Z");
  it("lists every chat flat, needs you first, then pinned, then running, then newest", () => {
    const rows = buildHomeList({
      items: [
        item({ threadId: "old", activityAt: "2026-10-01T10:00:00.000Z" }),
        item({ threadId: "new", activityAt: "2026-12-16T14:00:00.000Z" }),
        item({
          threadId: "running",
          attention: "running",
          runningSince: "2026-12-16T14:30:00.000Z",
        }),
        item({ threadId: "pinned", pinned: true, activityAt: "2026-11-01T10:00:00.000Z" }),
        item({ threadId: "needs", attention: "needs", needsKind: "approval" }),
        item({ threadId: "child", parentKey: "env:new" }),
      ],
      nowMs,
    });
    expect(rows.map((row) => row.type)).not.toContain("section");
    expect(rows.map((row) => row.key)).toEqual([
      "env:needs",
      "env:pinned",
      "env:running",
      "env:new",
      "env:old",
    ]);
    expect(rows.every((row) => row.type !== "chat" || !row.compact)).toBe(true);
  });

  it("ends Archived in a Show more row while it holds more than it shows", () => {
    const rows = buildHomeList({
      items: [
        item({ threadId: "live" }),
        item({ threadId: "a", settled: true }),
        item({ threadId: "b", settled: true, activityAt: "2026-12-15T10:00:00.000Z" }),
      ],
      nowMs,
      archived: { limit: 1, total: 5 },
    });
    expect(rows.map((row) => row.key)).toEqual(["env:live", "env:a", "more:settled"]);
    expect(rows.at(-1)).toMatchObject({ type: "more", hidden: 4 });
  });
});

describe("homeAccountSymbol", () => {
  it("puts the first name's initial in a circle, else a person", () => {
    expect(homeAccountSymbol("Sam")).toBe("s.circle");
    expect(homeAccountSymbol(" émile")).toBe("e.circle");
    expect(homeAccountSymbol("李")).toBe("person.crop.circle");
    expect(homeAccountSymbol(null)).toBe("person.crop.circle");
  });
});
