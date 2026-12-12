import { MessageId, ThreadId } from "@t3tools/contracts";
import { mFallback } from "gt-react-native";
import { expect, it } from "vite-plus/test";

import { botWatchSummary } from "./botWatchSummary";

const problem = {
  status: "failed",
  threadId: ThreadId.make("bot-thread"),
  messageId: MessageId.make("original"),
  startedAt: "2026-12-10T09:00:00Z",
  runId: null,
} as const;
const check = {
  checkedAt: "2026-12-12T09:00:00Z",
  changedAt: null,
  failures: 0,
  preview: null,
  error: null,
};
const task = {
  lastRunAt: "2026-12-11T09:00:00Z",
  lastRunStatus: "succeeded",
} as const;

it("keeps the failed message as the target after a newer reply and a quiet check", () => {
  const lastTurn = {
    ...problem,
    messageId: MessageId.make("newer"),
    startedAt: task.lastRunAt,
    status: "completed",
  } as const;
  const matterWatch = { ...check, lastTurn, lastProblem: problem };
  const outcome = botWatchSummary({ ...task, matterWatch }, mFallback);
  expect(outcome).toMatchObject({ failed: false, problem });
  expect(outcome?.summary).toContain("Reply completed");
  expect(outcome?.summary).toContain("Reply failed");
  expect(outcome?.summary).toContain("Check succeeded");
});

it("shows a check failure even before any check has succeeded", () => {
  const matterWatch = { ...check, failures: 1, checkedAt: null, error: "Page unavailable" };
  const summary = botWatchSummary({ ...task, matterWatch }, mFallback);
  expect(summary?.summary).toBe("Check failed · Page unavailable");
});

it("never treats a dispatch or an old host's successful check as a completed reply", () => {
  const lastTurn = { ...problem, status: "accepted" } as const;
  const matterWatch = { ...check, lastTurn };
  expect(botWatchSummary({ ...task, matterWatch }, mFallback)?.summary).toContain("Awaiting reply");
  expect(botWatchSummary({ ...task, matterWatch: check }, mFallback)?.summary).not.toContain(
    "Reply",
  );
});

it("a quiet check leaves an unconfirmed turn open for inspection", () => {
  const lastTurn = { ...problem, status: "stale" } as const;
  const matterWatch = { ...check, lastTurn };
  const outcome = botWatchSummary({ ...task, matterWatch }, mFallback);
  expect(outcome).toMatchObject({ failed: true, problem: lastTurn });
  expect(outcome?.summary).toContain("Reply unconfirmed");
  expect(outcome?.summary).toContain("Check succeeded");
});
