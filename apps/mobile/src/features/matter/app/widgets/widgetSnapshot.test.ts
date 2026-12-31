import type { MatterThreadItem } from "@t3tools/client-runtime/matter/timeline-feed";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { LimitPresentations } from "@t3tools/shared/usageLimits";
import { describe, expect, it } from "vite-plus/test";

import {
  buildWidgetActivity,
  buildWidgetUsageAccounts,
  chatLinkPath,
  connectedMachineName,
} from "./widgetSnapshot";

const NOW_MS = Date.parse("2026-06-10T12:00:00.000Z");
const hoursAgo = (hours: number) => new Date(NOW_MS - hours * 3_600_000).toISOString();
const ENV = EnvironmentId.make("env");

function chat(key: string, overrides: Partial<MatterThreadItem> = {}): MatterThreadItem {
  return {
    key: `env:${key}`,
    ref: { environmentId: ENV, threadId: ThreadId.make(key) },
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

const activity = (items: ReadonlyArray<MatterThreadItem>) =>
  buildWidgetActivity({
    items,
    nowMs: NOW_MS,
    projects: new Map([
      [
        "env:project",
        { title: "matter", projectIcon: { kind: "lucide", name: "rocket", color: "violet" } },
      ],
    ]),
    chatUrl: (ref) => `t3code://${chatLinkPath(ref)}`,
  });

describe("buildWidgetActivity", () => {
  it("leads with Needs you, then running chats by latest start, then the newest rest", () => {
    const result = activity([
      chat("old", { activityAt: hoursAgo(50) }),
      chat("new", { activityAt: hoursAgo(2) }),
      chat("early", { attention: "running", runningSince: hoursAgo(3), activityAt: hoursAgo(0) }),
      chat("late", { attention: "running", runningSince: hoursAgo(1), activityAt: hoursAgo(4) }),
      chat("ask", { attention: "needs", needsKind: "input", activityAt: hoursAgo(30) }),
      chat("snoozed", { snoozed: true }),
      chat("archived", { settled: true }),
      chat("child", { parentKey: "env:new", attention: "running" }),
    ]);
    expect(result.rows.map((row) => row.title)).toEqual(["ask", "late", "early", "new", "old"]);
    expect(result.needsYouCount).toBe(1);
    expect(result.workingCount).toBe(2);
  });

  it("names each row's state, line two, tile and link as the sidebar does", () => {
    const [ask, waiting, unread] = activity([
      chat("ask", { attention: "needs", needsKind: "approval", activityAt: hoursAgo(1) }),
      chat("waiting", {
        attention: "running",
        waitsOnBackground: true,
        runningSince: hoursAgo(2),
      }),
      chat("unread", {
        unread: true,
        projectKey: null,
        projectName: null,
        activityAt: hoursAgo(3),
      }),
    ]).rows;
    expect(ask).toMatchObject({
      id: "env:ask",
      state: "needs",
      line: "Approval",
      tile: { symbol: "folder.fill", tint: "systemPurple" },
      url: "t3code://threads/env/ask",
      at: Date.parse(hoursAgo(1)),
    });
    expect(waiting).toMatchObject({ state: "waiting", at: Date.parse(hoursAgo(2)) });
    expect(unread).toMatchObject({
      state: "unread",
      line: null,
      project: null,
      tile: { symbol: "bubble.left.fill", tint: "systemGray" },
    });
  });

  it("says a silent run is quiet, and since when", () => {
    const { rows, workingCount } = buildWidgetActivity({
      items: [chat("a", { attention: "running", runningSince: hoursAgo(3) })],
      nowMs: NOW_MS,
      quietSince: new Map([["env:a", hoursAgo(1)]]),
      chatUrl: (ref) => ref.threadId,
    });
    expect(rows[0]).toMatchObject({
      state: "quiet",
      line: "No activity",
      at: Date.parse(hoursAgo(1)),
    });
    expect(workingCount).toBe(1);
  });

  it("keeps six rows", () => {
    const items = Array.from({ length: 9 }, (_, index) =>
      chat(`c${index}`, { activityAt: hoursAgo(index + 1) }),
    );
    expect(activity(items).rows).toHaveLength(6);
  });
});

const window = (overrides: Partial<ServerProviderUsageWindow>): ServerProviderUsageWindow => ({
  id: "session",
  kind: "session",
  label: "5h",
  usedPercent: 0,
  windowDurationMins: 300,
  ...overrides,
});

function presentations(
  providers: ReadonlyArray<{
    readonly instanceId: string;
    readonly driver: string;
    readonly displayName: string;
    readonly email?: string;
    readonly windows: ReadonlyArray<ServerProviderUsageWindow>;
  }>,
): LimitPresentations {
  return new Map([
    [
      ENV,
      {
        entry: { target: { label: "Studio" } },
        serverConfig: {
          providers: providers.map(
            (provider) =>
              ({
                instanceId: provider.instanceId,
                driver: provider.driver,
                displayName: provider.displayName,
                enabled: true,
                installed: true,
                status: "ready",
                availability: "available",
                auth: { status: "authenticated", email: provider.email },
                usageLimits: {
                  checkedAt: new Date(NOW_MS).toISOString(),
                  windows: provider.windows,
                },
              }) as unknown as ServerProvider,
          ),
        },
      },
    ],
  ]);
}

describe("buildWidgetUsageAccounts", () => {
  it("shows each account's tightest account-wide window, least left first", () => {
    const accounts = buildWidgetUsageAccounts(
      presentations([
        {
          instanceId: "claude",
          driver: "claudeAgent",
          displayName: "Claude",
          email: "chris@example.com",
          windows: [
            window({ usedPercent: 20, resetsAt: new Date(NOW_MS + 3_600_000).toISOString() }),
            window({ id: "weekly", kind: "weekly", label: "Weekly", usedPercent: 50 }),
            window({
              id: "fable",
              kind: "weekly",
              label: "Weekly · Fable",
              usedPercent: 95,
              modelIds: ["fable"],
            }),
          ],
        },
        {
          instanceId: "codex",
          driver: "codex",
          displayName: "codex@example.com",
          windows: [window({ usedPercent: 90 })],
        },
      ]),
      NOW_MS,
    );
    expect(accounts).toEqual([
      expect.objectContaining({ driver: "codex", left: 10, window: "5 hours", resetsAt: null }),
      expect.objectContaining({ driver: "claudeAgent", name: "Claude", left: 50, window: "Week" }),
    ]);
    // Never an email, even when it is all the account is called by.
    expect(accounts[0]!.name).not.toContain("@");
  });

  it("ignores Antigravity's Claude and GPT pool when normal Gemini windows exist", () => {
    const accounts = buildWidgetUsageAccounts(
      presentations([
        {
          instanceId: "antigravity",
          driver: "antigravity",
          displayName: "Antigravity",
          windows: [
            window({ id: "gemini-5h", kind: "session", label: "Session", usedPercent: 2 }),
            window({ id: "gemini-weekly", kind: "weekly", label: "Weekly", usedPercent: 35 }),
            window({
              id: "3p-5h",
              kind: "session",
              label: "Claude and GPT session",
              usedPercent: 0,
            }),
            window({
              id: "3p-weekly",
              kind: "weekly",
              label: "Claude and GPT weekly",
              usedPercent: 42,
            }),
          ],
        },
      ]),
      NOW_MS,
    );
    expect(accounts).toEqual([
      expect.objectContaining({
        driver: "antigravity",
        left: 65,
        window: "Week",
      }),
    ]);
  });
});

describe("connectedMachineName", () => {
  const machine = (label: string, phase: string) => ({
    entry: { target: { label } },
    connection: { phase },
  });
  it("names the one connected machine, and none when several are", () => {
    expect(connectedMachineName([machine("Studio", "connected"), machine("Air", "offline")])).toBe(
      "Studio",
    );
    expect(
      connectedMachineName([machine("Studio", "connected"), machine("Air", "connected")]),
    ).toBeNull();
  });
});
