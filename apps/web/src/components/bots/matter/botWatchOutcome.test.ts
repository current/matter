import { MessageId, ThreadId } from "@t3tools/contracts";
import { mFallback } from "gt-react";
import { expect, it } from "vite-plus/test";

import { botWatchOutcome } from "./botWatchOutcome";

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
  lastRunError: null,
} as const;
const format = (at: string) => at.slice(0, 10);

it("shows rejected dispatches without linking to a nonexistent message", () => {
  const lastTurn = { ...problem, status: "dispatch_failed" } as const;
  const matterWatch = { ...check, lastTurn, lastProblem: lastTurn };
  expect(botWatchOutcome({ ...task, matterWatch }, format, mFallback)).toMatchObject({
    label: "Couldn’t start task",
    failed: true,
    problem: undefined,
  });
});

it("keeps the failed message as the target after a newer reply and a quiet check", () => {
  const lastTurn = {
    ...problem,
    messageId: MessageId.make("newer"),
    startedAt: task.lastRunAt,
    status: "completed",
  } as const;
  const matterWatch = { ...check, lastTurn, lastProblem: problem };
  const outcome = botWatchOutcome({ ...task, matterWatch }, format, mFallback);
  expect(outcome).toMatchObject({ failed: false, problem, label: "Reply completed" });
  expect(outcome?.details).toContain("2026-12-10");
  expect(outcome?.details).toContain("2026-12-11");
  expect(outcome?.details).toContain("Check succeeded · 2026-12-12");
});

it("never treats a dispatch or an old host's successful check as a completed reply", () => {
  const lastTurn = { ...problem, status: "accepted" } as const;
  const matterWatch = { ...check, lastTurn };
  expect(botWatchOutcome({ ...task, matterWatch }, format, mFallback)?.label).toContain(
    "Awaiting reply",
  );
  expect(botWatchOutcome({ ...task, matterWatch: check }, format, mFallback)).toMatchObject({
    label: "Checked",
    problem: undefined,
  });
});

it("shows a failed poll separately from the earlier completed reply", () => {
  const lastTurn = { ...problem, status: "completed", startedAt: task.lastRunAt } as const;
  const matterWatch = { ...check, lastTurn, failures: 1, error: "Page unavailable" };
  const outcome = botWatchOutcome({ ...task, matterWatch }, format, mFallback);
  expect(outcome).toMatchObject({ label: "Check failed", problem: undefined, failed: true });
  expect(outcome?.details).toContain("Reply completed · 2026-12-11");
  expect(outcome?.details).toContain("Page unavailable");
});
