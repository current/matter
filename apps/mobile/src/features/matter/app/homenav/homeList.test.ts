import type { MatterThreadItem } from "@t3tools/client-runtime/matter/timeline-feed";
import { describe, expect, it } from "vite-plus/test";

import { buildHomeList, foldHomeNeeds, homeAccountSymbol, homeBotItems } from "./homeList";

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

describe("foldHomeNeeds", () => {
  const at = (minutes: number) => new Date(Date.UTC(2026, 11, 16, 9, minutes)).toISOString();
  const waiting = (count: number) =>
    Array.from({ length: count }, (_, index) =>
      item({ threadId: `needs-${index}`, attention: "needs", activityAt: at(index) }),
    );
  const keys = (items: MatterThreadItem[], open: boolean) =>
    foldHomeNeeds(buildHomeList({ items, nowMs: Date.UTC(2026, 11, 16, 15) }), open).map((entry) =>
      entry.key.replace("env:", ""),
    );

  it("keeps the three newest waiting chats and the chat just used, and puts the rest behind a row", () => {
    const items = [...waiting(5), item({ threadId: "used", activityAt: at(59) })];
    const top = ["needs-4", "needs-3", "needs-2", "needs-more"];
    expect(keys(items, false)).toEqual([...top, "used"]);
    expect(keys(items, true)).toEqual([...top, "needs-1", "needs-0", "used"]);
  });

  it("never hides a single chat", () => {
    expect(keys(waiting(4), false)).toEqual(["needs-3", "needs-2", "needs-1", "needs-0"]);
  });

  it("counts a failed run only until it is opened", () => {
    const failed = item({ threadId: "failed", failed: true, unread: true, activityAt: at(30) });
    expect(keys([...waiting(4), failed], false)).toEqual([
      "failed",
      "needs-3",
      "needs-2",
      "needs-more",
    ]);
    expect(keys([...waiting(4), { ...failed, unread: false }], false)).toEqual([
      "needs-3",
      "needs-2",
      "needs-1",
      "needs-0",
      "failed",
    ]);
  });

  it("drops a bot's read failure though another of its chats is unread", () => {
    const [row] = homeBotItems(
      [
        item({ threadId: "matter-bot-rex", botId: "rex", failed: true, activityAt: at(9) }),
        item({ threadId: "topic", botId: "rex", unread: true, activityAt: at(1) }),
      ],
      [rex],
    );
    expect(row).toMatchObject({ failed: false, unread: true });
  });
});

describe("buildHomeList", () => {
  const nowMs = Date.parse("2026-12-16T15:00:00.000Z");
  it("lists every chat flat, needs you first, then pinned, then by newest activity, running or not", () => {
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
      "env:new",
      "env:running",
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
