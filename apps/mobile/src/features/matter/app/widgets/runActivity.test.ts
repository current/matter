import type { MatterThreadItem } from "@t3tools/client-runtime/matter/timeline-feed";
import { EnvironmentId, ThreadId, type OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  finishedRunActivity,
  nextRunActivity,
  pickRunActivityChat,
  runActivityContent,
  runPlanStep,
  type RunActivityContent,
} from "./runActivity";

const NOW_MS = Date.parse("2026-06-10T12:00:00.000Z");
const hoursAgo = (hours: number) => new Date(NOW_MS - hours * 3_600_000).toISOString();

function chat(key: string, overrides: Partial<MatterThreadItem> = {}): MatterThreadItem {
  return {
    key: `env:${key}`,
    ref: { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make(key) },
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
    providerName: "Codex",
    driver: null,
    pullRequest: null,
    parentKey: null,
    createdAt: hoursAgo(48),
    branch: null,
    worktreePath: null,
    ...overrides,
  };
}

const picked = (items: ReadonlyArray<MatterThreadItem>) =>
  pickRunActivityChat(items, NOW_MS)?.item.title ?? null;

describe("pickRunActivityChat", () => {
  it("takes the chat that needs you before any running one", () => {
    expect(
      picked([
        chat("run", { attention: "running", runningSince: hoursAgo(0.1) }),
        chat("ask", { attention: "needs", needsKind: "input", activityAt: hoursAgo(3) }),
      ]),
    ).toBe("ask");
  });

  it("counts a subagent's request as its chat's", () => {
    expect(
      picked([
        chat("parent", { attention: "running", runningSince: hoursAgo(1) }),
        chat("child", { parentKey: "env:parent", attention: "needs", needsKind: "approval" }),
      ]),
    ).toBe("parent");
    expect(
      pickRunActivityChat(
        [
          chat("parent", { attention: "running", runningSince: hoursAgo(1) }),
          chat("child", { parentKey: "env:parent", attention: "needs", needsKind: "approval" }),
        ],
        NOW_MS,
      )?.state.tone,
    ).toBe("needs");
  });

  it("else takes the running chat that started last, and nothing once all are idle", () => {
    expect(
      picked([
        chat("first", { attention: "running", runningSince: hoursAgo(2) }),
        chat("last", { attention: "running", runningSince: hoursAgo(1) }),
        chat("failed", { failed: true, unread: true }),
      ]),
    ).toBe("last");
    expect(picked([chat("failed", { failed: true, unread: true }), chat("idle")])).toBeNull();
  });
});

const todo = (statuses: ReadonlyArray<"pending" | "running" | "completed">) =>
  ({
    item: {
      type: "todo_list",
      steps: statuses.map((status, index) => ({ id: `s${index}`, text: `Step ${index}`, status })),
    },
  }) as unknown as OrchestrationV2ProjectedTurnItem;

describe("runPlanStep", () => {
  it("reads the newest plan's running step, else its next one", () => {
    expect(runPlanStep([todo(["completed", "running", "pending"])])).toEqual({
      index: 2,
      count: 3,
    });
    expect(runPlanStep([todo(["completed", "pending"])])).toEqual({ index: 2, count: 2 });
    expect(runPlanStep([todo(["completed", "completed"])])).toEqual({ index: 2, count: 2 });
    expect(
      runPlanStep([todo(["completed", "pending"]), todo(["running", "pending", "pending"])]),
    ).toEqual({ index: 1, count: 3 });
    expect(runPlanStep([])).toBeNull();
  });
});

describe("run activity content", () => {
  const running = pickRunActivityChat(
    [chat("run", { attention: "running", runningSince: hoursAgo(1) })],
    NOW_MS,
  )!;
  const content = (overrides: Partial<Parameters<typeof runActivityContent>[0]> = {}) =>
    runActivityContent({
      chat: running,
      preview: "Codex is responding…",
      phaseLabel: null,
      step: null,
      project: undefined,
      startedAt: null,
      url: "t3code://threads/env/run",
      ...overrides,
    });

  it("says the phase while it answers, line two otherwise", () => {
    expect(content({ phaseLabel: "Running command" }).status).toBe("Running command");
    expect(content().status).toBe("Codex is responding…");
    expect(content()).toMatchObject({
      id: "env:run",
      phase: "running",
      startedAt: Date.parse(hoursAgo(1)),
      tile: { symbol: "bubble.left.fill", tint: "systemGray" },
      text: { stepOf: "Step {index} of {count}" },
    });
  });

  it("marks the run done or failed once it ends, and keeps that until it is ended", () => {
    const live = content();
    const finish = (previous: RunActivityContent) => finishedRunActivity(previous, "failed", null);
    const finished = nextRunActivity(live, null, finish);
    expect(finished).toMatchObject({ id: "env:run", phase: "failed", status: "Failed" });
    expect(nextRunActivity(finished, null, finish)).toBe(finished);
    expect(nextRunActivity(finished, live, finish)).toBe(live);
    expect(nextRunActivity(null, null, finish)).toBeNull();
  });
});
