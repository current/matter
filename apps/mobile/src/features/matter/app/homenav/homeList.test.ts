import type { MatterThreadItem } from "@t3tools/client-runtime/matter/timeline-feed";
import { describe, expect, it } from "vite-plus/test";

import { homeBotItems, homeRowDay } from "./homeList";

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
    expect(homeRowDay(new Date(2026, 11, 9, 9, 0).toISOString(), now)).toBe("older");
  });
});
