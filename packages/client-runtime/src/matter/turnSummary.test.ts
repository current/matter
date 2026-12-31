import { NodeId, ProviderThreadId, RunAttemptId, RunId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { deriveMatterTurnSummaries } from "./turnSummary.ts";

const runId = RunId.make("run-1");
const providerThreadId = ProviderThreadId.make("provider-thread");
const rootNodeId = NodeId.make("root");
const run = {
  id: runId,
  status: "completed",
  startedAt: DateTime.makeUnsafe("2026-12-23T10:00:00Z"),
  completedAt: DateTime.makeUnsafe("2026-12-23T10:02:00Z"),
} as const;
const attempts = ["first", "retry"].map((id) => ({
  id: RunAttemptId.make(id),
  runId,
  rootNodeId,
  providerThreadId,
}));
const turn = (attempt: string, usage: object | null, nodeId = rootNodeId) => ({
  nodeId,
  providerThreadId,
  runAttemptId: RunAttemptId.make(attempt),
  ...(usage && {
    turnTokenUsage: {
      usageScope: "main_agent" as const,
      usageStatus: "complete" as const,
      hasSubagents: false,
      inputTokens: 0,
      outputTokens: 0,
      ...usage,
    },
  }),
});
const summarize = (overrides: Partial<Parameters<typeof deriveMatterTurnSummaries>[0]>) =>
  deriveMatterTurnSummaries({
    runs: [run],
    attempts,
    providerTurns: [],
    checkpoints: [],
    timedRunIds: new Set(),
    ...overrides,
  }).get(runId);

describe("deriveMatterTurnSummaries", () => {
  it("counts new tokens over every attempt, leaving out cache reads and subagents", () => {
    const providerTurns = [
      turn("first", { inputTokens: 100_000, cachedInputTokens: 90_000, outputTokens: 2_000 }),
      turn("retry", { inputTokens: 5_000, outputTokens: 1_000 }),
      turn("retry", { inputTokens: 700_000, outputTokens: 9_000 }, NodeId.make("subagent")),
    ];
    expect(summarize({ providerTurns })?.tokens).toEqual({
      total: 18_000,
      input: 15_000,
      output: 3_000,
      cached: 90_000,
    });
    // A turn without counts would make the total read low.
    expect(
      summarize({ providerTurns: [...providerTurns, turn("retry", null)] })?.tokens,
    ).toBeNull();
  });

  it("uses the totals of a cut file list and adds the turn's other repositories", () => {
    const file = { path: "a.ts", kind: "modified", additions: 1, deletions: 1 };
    expect(
      summarize({
        checkpoints: [
          {
            runId,
            files: [file],
            filesTotal: { count: 40, additions: 400, deletions: 80 },
            repositories: [
              { name: "docs", relativePath: "docs", files: [file], baselineMissing: false },
            ] as never,
          },
        ],
      })?.changes,
    ).toEqual({ files: 41, additions: 401, deletions: 81 });
  });

  it("leaves out the time another row says, and a run that is still going", () => {
    expect(summarize({})?.durationMs).toBe(120_000);
    expect(summarize({ timedRunIds: new Set([runId]) })).toBeUndefined();
    expect(summarize({ runs: [{ ...run, status: "waiting", completedAt: null }] })).toBeUndefined();
  });
});
