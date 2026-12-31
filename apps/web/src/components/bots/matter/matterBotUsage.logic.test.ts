import { NodeId, ProviderThreadId, RunAttemptId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { TurnTokenUsage } from "@t3tools/contracts/providerRuntime";
import { expect, it } from "vite-plus/test";

import { botChatUsage, botSessionCost } from "./matterBotUsage.logic";

const attempt = {
  id: RunAttemptId.make("main"),
  providerThreadId: ProviderThreadId.make("provider-thread"),
  rootNodeId: NodeId.make("root"),
};
const usage = {
  usageScope: "main_agent",
  usageStatus: "complete",
  hasSubagents: true,
  inputTokens: 100,
  cachedInputTokens: 70,
  cacheCreationTokens: 10,
  outputTokens: 20,
  reasoningTokens: 5,
  otherUsage: { inputTokens: 900, outputTokens: 42 },
  models: ["agent"],
} as const satisfies TurnTokenUsage;
const turn = {
  status: "completed",
  runAttemptId: attempt.id,
  providerThreadId: attempt.providerThreadId,
  nodeId: attempt.rootNodeId,
  turnTokenUsage: usage,
} as const;

it("counts continuations once without adding children, cache, reasoning or other ledger usage", () => {
  const { total, models } = botChatUsage(
    [attempt],
    [
      turn,
      { ...turn, turnTokenUsage: { ...usage, models: ["agent", "fallback"] } },
      { ...turn, runAttemptId: null },
      { ...turn, providerThreadId: ProviderThreadId.make("native-child") },
      { ...turn, nodeId: NodeId.make("child") },
      { ...turn, turnTokenUsage: { ...usage, localCommand: true } },
      { ...turn, promptDropped: true },
      { ...turn, status: "running" },
    ],
  );
  expect(total).toEqual({ input: 200, output: 40, turns: 2, complete: 2 });
  expect(models.get("agent")).toMatchObject({ input: 100, output: 20 });
  expect(models.get(null)).toMatchObject({ input: 100, output: 20 });
  expect(models.size).toBe(2);
});

it("distinguishes a reported zero from missing counts and keeps incomplete turns in coverage", () => {
  const { turnTokenUsage: _, ...unreported } = turn;
  const { total, models } = botChatUsage(
    [attempt],
    [
      unreported,
      {
        ...turn,
        turnTokenUsage: {
          usageScope: "main_agent",
          usageStatus: "unavailable",
          hasSubagents: false,
        },
      },
      {
        ...turn,
        status: "failed",
        model: "actual",
        turnTokenUsage: {
          usageScope: "main_agent",
          usageStatus: "partial",
          hasSubagents: false,
          inputTokens: 0,
        },
      },
    ],
  );
  expect(total).toEqual({ input: 0, output: null, turns: 3, complete: 0 });
  expect(models.get(undefined)).toEqual({ input: null, output: null, turns: 2, complete: 0 });
  expect(models.get("actual")).toMatchObject({ input: 0, output: null });
});

it("keeps the active session’s reported cost separate from previous sessions and child chats", () => {
  const thread = { id: ThreadId.make("chat"), activeProviderThreadId: attempt.providerThreadId };
  const active = {
    id: attempt.providerThreadId,
    appThreadId: thread.id,
    contextUsage: { usedTokens: 10, cost: { amount: 0.004, currency: "EUR" } },
  };
  const previous = { ...active, id: ProviderThreadId.make("old") };
  const child = { ...active, appThreadId: ThreadId.make("other") };
  expect(botSessionCost(thread, [previous, child])).toBeUndefined();
  expect(botSessionCost(thread, [previous, { ...active, contextUsage: null }])).toBeUndefined();
  expect(botSessionCost(thread, [previous, active])).toEqual({ amount: 0.004, currency: "EUR" });
});
