import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture, type ThreadFixtureOverrides } from "../../../test-fixtures";
import {
  attachListedAncestors,
  compactAge,
  formatResetLabel,
  indexChildrenByParent,
  parentsWithNeedsChild,
  pickUsageMeters,
  shortWindowLabel,
  subagentStatus,
} from "./matterFinalSidebar.logic";
import { toMatterThreadItem } from "./matterSidebar.logic";

const NOW_ISO = "2026-03-10T15:00:00.000Z";
const NOW_MS = Date.parse(NOW_ISO);
const env = EnvironmentId.make("local");
const MATTER = { key: "local:matter", name: "Matter" };

function item(
  id: string,
  overrides: ThreadFixtureOverrides = {},
  project: { key: string; name: string } | null = MATTER,
) {
  return toMatterThreadItem(
    makeThreadFixture({
      environmentId: env,
      id: ThreadId.make(id),
      projectId: ProjectId.make(project?.key ?? "none"),
      title: id,
      latestUserMessageAt: "2026-03-10T14:00:00.000Z",
      ...overrides,
    }),
    project,
    NOW_ISO,
  );
}

const running = {
  runtime: {
    status: "running" as const,
    activeRunId: RunId.make("run"),
    activityStartedAt: "2026-03-10T14:56:00.000Z",
    providerInstanceId: ProviderInstanceId.make("codex"),
    providerName: "Codex",
    lastError: null,
    updatedAt: NOW_ISO,
  },
};

const subagentOf = (parent: string) => ({
  lineage: {
    rootThreadId: ThreadId.make(parent),
    parentThreadId: ThreadId.make(parent),
    relationshipToParent: "subagent" as const,
  },
});

const pullRequest = (number: number, state: "open" | "merged" | null, isDraft = false) => ({
  pullRequests: [
    {
      host: "github.com",
      repository: "current/matter",
      number,
      url: `https://github.com/current/matter/pull/${number}`,
      source: "manual" as const,
      linkedAt: "2026-03-10T10:00:00.000Z",
      stack: null,
      snapshot:
        state === null
          ? null
          : {
              state,
              title: "A change",
              headBranch: "feature",
              baseBranch: "main",
              isDraft,
              updatedAt: null,
              syncedAt: NOW_ISO,
            },
    },
  ],
});

describe("compactAge", () => {
  it("never says just now and steps through units", () => {
    expect(compactAge(NOW_ISO, NOW_MS)).toBe("1m");
    expect(compactAge("2026-03-10T14:46:00.000Z", NOW_MS)).toBe("14m");
    expect(compactAge("2026-03-10T12:00:00.000Z", NOW_MS)).toBe("3h");
    expect(compactAge("2026-03-08T15:00:00.000Z", NOW_MS)).toBe("2d");
    expect(compactAge("2026-02-24T15:00:00.000Z", NOW_MS)).toBe("2w");
    expect(compactAge(null, NOW_MS)).toBe("");
  });
});

describe("thread item lineage and pull requests", () => {
  it("keys a subagent and a delegated task under their parent", () => {
    expect(item("child", subagentOf("parent")).parentKey).toBe("local:parent");
    expect(
      item("task", {
        delegatedFrom: {
          environmentId: EnvironmentId.make("remote"),
          threadId: ThreadId.make("p"),
          title: "Parent",
        },
      }).parentKey,
    ).toBe("remote:p");
    expect(item("plain").parentKey).toBeNull();
  });

  it("reads the PR badge state from the snapshot", () => {
    expect(item("a", pullRequest(12, null)).pullRequest).toEqual({ number: 12, state: "open" });
    expect(item("b", pullRequest(13, "open", true)).pullRequest).toEqual({
      number: 13,
      state: "draft",
    });
    expect(item("c", pullRequest(14, "merged")).pullRequest).toEqual({
      number: 14,
      state: "merged",
    });
    expect(item("d").pullRequest).toBeNull();
  });
});

describe("subagent trees", () => {
  const parent = item("parent");
  const under = (child: ReturnType<typeof item>, ancestor = parent.key) => ({
    ...child,
    ancestorKey: ancestor,
  });
  const done = under(
    item("done", { ...subagentOf("parent"), latestUserMessageAt: "2026-03-10T14:50:00.000Z" }),
  );
  const live = under(item("live", { ...subagentOf("parent"), ...running }));
  const blocked = under(item("blocked", { ...subagentOf("parent"), hasPendingUserInput: true }));

  it("orders blocked, then running, then done children under their parent", () => {
    const unrelated = item("unrelated");
    const index = indexChildrenByParent([done, live, blocked, under(unrelated, unrelated.key)]);
    expect(index.get(parent.key)!.map((child) => child.title)).toEqual(["blocked", "live", "done"]);
    expect(index.size).toBe(1);
  });

  it("nests a subagent's own subagents under the nearest listed ancestor", () => {
    const shell = (id: string, parentId: string | null) => ({
      id: ThreadId.make(id),
      environmentId: env,
      archivedAt: null,
      delegatedFrom: null,
      lineage:
        parentId === null
          ? { rootThreadId: ThreadId.make(id), parentThreadId: null, relationshipToParent: null }
          : {
              rootThreadId: ThreadId.make("parent"),
              parentThreadId: ThreadId.make(parentId),
              relationshipToParent: "subagent" as const,
            },
    });
    const threads = [
      shell("parent", null),
      shell("child", "parent"),
      { ...shell("archived-child", "parent"), archivedAt: "2026-03-10T14:00:00.000Z" },
      shell("grandchild", "child"),
      shell("great-grandchild", "archived-child"),
      shell("orphan", "missing"),
    ];
    const children = attachListedAncestors(
      [
        item("child", subagentOf("parent")),
        item("grandchild", subagentOf("child")),
        item("great-grandchild", subagentOf("archived-child")),
        item("orphan", subagentOf("missing")),
      ],
      threads,
    );
    expect(children.map((child) => child.ancestorKey)).toEqual([
      parent.key,
      parent.key,
      parent.key,
      "local:orphan",
    ]);
    const index = indexChildrenByParent(children);
    expect(
      index
        .get(parent.key)!
        .map((child) => child.title)
        .toSorted(),
    ).toEqual(["child", "grandchild", "great-grandchild"]);
    expect(index.size).toBe(1);
  });

  it("keeps parents whose subagents need you", () => {
    const settled = item("settled", { settledOverride: "settled" });
    const ask = under(
      item("ask", { ...subagentOf("settled"), hasPendingUserInput: true }),
      settled.key,
    );
    const lost = under(item("lost", { hasPendingUserInput: true }), "local:archived");
    const children = [done, live, blocked, ask, lost];
    const index = indexChildrenByParent(children);
    const needsChildParents = parentsWithNeedsChild(index);
    expect([...needsChildParents].toSorted()).toEqual(["local:archived", parent.key, settled.key]);
  });

  it("doesn't raise a parent for a subagent that was not allowed to do something", () => {
    const stopped = under(
      item("stopped", {
        ...subagentOf("parent"),
        source: { latestRunPermissionDenied: true } as NonNullable<
          ThreadFixtureOverrides["source"]
        >,
      }),
      parent.key,
    );
    expect(stopped.needsKind).toBe("blocked");
    expect(parentsWithNeedsChild(indexChildrenByParent([stopped])).size).toBe(0);
  });

  it("labels children with elapsed time, a raised hand, or done", () => {
    expect(subagentStatus(live, NOW_MS)).toEqual({ tone: "running", age: "4m" });
    expect(subagentStatus(blocked, NOW_MS)).toEqual({ tone: "needs", age: null });
    expect(subagentStatus(done, NOW_MS)).toEqual({ tone: "done", age: null });
  });
});

describe("usage meters", () => {
  const window = (
    id: string,
    kind: ServerProviderUsageWindow["kind"],
    usedPercent: number,
    extra: Partial<ServerProviderUsageWindow> = {},
  ): ServerProviderUsageWindow => ({ id, kind, label: id, usedPercent, ...extra });
  const provider = (
    instanceId: string,
    driver: string,
    windows: ReadonlyArray<ServerProviderUsageWindow>,
  ) =>
    ({
      instanceId,
      driver,
      displayName: instanceId,
      enabled: true,
      usageLimits: { checkedAt: NOW_ISO, windows },
    }) as unknown as ServerProvider;

  it("labels windows briefly", () => {
    expect(shortWindowLabel(window("Session", "session", 1, { windowDurationMins: 300 }))).toBe(
      "5h",
    );
    expect(shortWindowLabel(window("Weekly", "weekly", 1))).toBe("week");
    expect(shortWindowLabel(window("Credits", "other", 1))).toBe("Credits");
  });

  it("shows each provider's tightest general window, one account per provider", () => {
    const meters = pickUsageMeters([
      provider("claudeAgent", "claudeAgent", [
        window("Session", "session", 40, { windowDurationMins: 300 }),
        window("Weekly", "weekly", 61.6),
        window("Fable", "weekly", 99, { modelIds: ["claude-fable-5-2"] }),
      ]),
      provider("claude-alt", "claudeAgent", [window("Weekly", "weekly", 20)]),
      provider("codex", "codex", [window("Weekly", "weekly", 12)]),
      provider("grok", "grok", [window("Weekly", "weekly", 5)]),
    ]);
    expect(
      meters.map((meter) => [
        meter.accountName,
        meter.windowLabel,
        meter.usedPercent,
        meter.remainingPercent,
      ]),
    ).toEqual([
      ["claudeAgent", "week", 62, 38],
      ["codex", "week", 12, 88],
    ]);
  });

  it("leaves out the providers hidden in Settings", () => {
    const meters = pickUsageMeters(
      [
        provider("claudeAgent", "claudeAgent", [window("Weekly", "weekly", 62)]),
        provider("codex", "codex", [window("Weekly", "weekly", 12)]),
        provider("grok", "grok", [window("Weekly", "weekly", 5)]),
      ],
      2,
      ["claudeAgent"],
    );
    expect(meters.map((meter) => meter.accountName)).toEqual(["codex", "grok"]);
  });

  it("shows Antigravity's normal Gemini usage instead of the Claude and GPT pool", () => {
    const antigravity = provider("antigravity", "antigravity", [
      window("gemini-5h", "session", 2, { label: "Session", windowDurationMins: 300 }),
      window("gemini-weekly", "weekly", 35, { label: "Weekly", windowDurationMins: 10080 }),
      window("3p-5h", "session", 0, { label: "Claude and GPT session", windowDurationMins: 300 }),
      window("3p-weekly", "weekly", 42, {
        label: "Claude and GPT weekly",
        windowDurationMins: 10080,
      }),
    ]);
    const meters = pickUsageMeters([antigravity], 3);
    expect(meters).toEqual([
      expect.objectContaining({
        key: "antigravity:gemini-weekly",
        driver: "antigravity",
        windowLabel: "week",
        usedPercent: 35,
      }),
    ]);

    const hotSession = provider("antigravity", "antigravity", [
      window("gemini-5h", "session", 80, { label: "Session", windowDurationMins: 300 }),
      window("gemini-weekly", "weekly", 35, { label: "Weekly", windowDurationMins: 10080 }),
      window("3p-weekly", "weekly", 95, {
        label: "Claude and GPT weekly",
        windowDurationMins: 10080,
      }),
    ]);
    expect(pickUsageMeters([hotSession], 3)).toEqual([
      expect.objectContaining({
        key: "antigravity:gemini-5h",
        windowLabel: "5h",
        usedPercent: 80,
      }),
    ]);

    const thirdPartyOnly = provider("antigravity", "antigravity", [
      window("3p-weekly", "weekly", 42, {
        label: "Claude and GPT weekly",
        windowDurationMins: 10080,
      }),
    ]);
    expect(pickUsageMeters([thirdPartyOnly], 3)).toEqual([
      expect.objectContaining({
        key: "antigravity:3p-weekly",
        windowLabel: "week",
        usedPercent: 42,
      }),
    ]);
  });

  it("formats near resets and drops far ones", () => {
    expect(formatResetLabel("2026-03-10T17:14:00.000Z", NOW_MS)).toBe("2h 14m");
    expect(formatResetLabel("2026-03-10T15:20:00.000Z", NOW_MS)).toBe("20m");
    expect(formatResetLabel("2026-03-12T15:00:00.000Z", NOW_MS)).toBeNull();
    expect(formatResetLabel("2026-03-10T14:59:00.000Z", NOW_MS)).toBeNull();
    expect(formatResetLabel(NOW_ISO, NOW_MS)).toBeNull();
  });
});
