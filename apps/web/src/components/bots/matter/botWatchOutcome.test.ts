import { EnvironmentId, MessageId, ProjectId, ScheduledTaskId, ThreadId } from "@t3tools/contracts";
import { mFallback } from "gt-react";
import { expect, it } from "vite-plus/test";

import { botWatchOutcome, routineReviewKey } from "./botWatchOutcome";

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
const missed = {
  id: "slot",
  kind: "missed",
  occurredAt: "2026-12-12T09:00:00Z",
  observedAt: "2026-12-12T10:00:00Z",
  count: 1,
  recoveredAt: null,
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
  expect(outcome).toMatchObject({ failed: true, problem, label: "Reply failed" });
  expect(outcome?.details).toContain("2026-12-10");
  expect(outcome?.details).toContain("Reply completed · 2026-12-11");
  expect(outcome?.details).toContain("Check succeeded · 2026-12-12");
});

it("never treats a dispatch or an old host's successful check as a completed reply", () => {
  const lastTurn = { ...problem, status: "accepted" } as const;
  const matterWatch = { ...check, lastTurn };
  expect(botWatchOutcome({ ...task, matterWatch }, format, mFallback)?.label).toContain(
    "Awaiting reply",
  );
  const held = botWatchOutcome(
    {
      ...task,
      matterWatch,
      lastRunStatus: "failed",
      lastRunError: "Held in queue",
    },
    format,
    mFallback,
  );
  expect(held).toMatchObject({
    failed: true,
    problem: undefined,
    issues: [{ kind: "scheduler", date: null }],
  });
  expect(held?.details).toContain("Held in queue");
  expect(held?.details).toContain("Awaiting reply");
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
  const page = botWatchOutcome(
    {
      ...task,
      matterWatch,
      matterIncident: { ...missed, kind: "page_check_failed" },
    },
    format,
    mFallback,
  );
  expect(page).toMatchObject({ label: "Page check failed", problem: undefined });
  expect(page?.details).toContain("Page unavailable");
});

it("dates a missed slot independently of dispatch and never invents a message", () => {
  const lastTurn = { ...problem, status: "completed", startedAt: task.lastRunAt } as const;
  const failed = { ...task, lastRunStatus: "failed", lastRunError: "Host unavailable" } as const;
  const matterWatch = { ...check, checkedAt: null, lastTurn };
  const outcome = botWatchOutcome(
    { ...failed, matterWatch, matterIncident: missed },
    format,
    mFallback,
  );
  expect(outcome).toMatchObject({
    label: "Missed run",
    failed: true,
    problem: undefined,
    issues: [{ kind: "missed", date: "2026-12-12", error: "Host unavailable" }],
  });
  expect(outcome?.details).toContain("Reply completed · 2026-12-11");
  expect(
    botWatchOutcome({ ...failed, lastRunAt: null, matterIncident: missed }, format, mFallback),
  ).toMatchObject({
    label: "Missed run",
    problem: undefined,
    failed: true,
  });
  expect(botWatchOutcome({ ...failed, matterWatch }, format, mFallback)).toMatchObject({
    issues: [{ kind: "scheduler", date: null, identity: null, error: "Host unavailable" }],
  });
});

const binding = {
  botId: "bot",
  id: ScheduledTaskId.make("routine"),
  createdAt: "2026-12-09T09:00:00Z",
  projectId: ProjectId.make("project"),
  threadId: problem.threadId,
};
const host = EnvironmentId.make("one");

it("reviews a failed check independently from a prior turn and keeps the mark only through that incident", () => {
  const matterIncident = { ...missed, kind: "gmail_check_failed" } as const;
  const matterWatch = { ...check, failures: 1, error: "Account unavailable", lastProblem: problem };
  const outcome = botWatchOutcome({ ...task, matterWatch, matterIncident }, format, mFallback)!;
  expect(outcome).toMatchObject({
    label: "Gmail check failed",
    problem,
    issues: [
      { kind: "check", date: "2026-12-12" },
      { kind: "turn", date: "2026-12-10" },
    ],
  });
  const issue = outcome.issues[0]!;
  const key = routineReviewKey(host, binding, issue);
  expect(key).not.toBeNull();
  expect(key).not.toContain(matterWatch.error);
  expect(key).not.toEqual(routineReviewKey(host, binding, outcome.issues[1]!));
  expect(key).not.toEqual(routineReviewKey(EnvironmentId.make("two"), binding, issue));
  expect(key).not.toEqual(routineReviewKey(host, { ...binding, botId: "other" }, issue));
  expect(key).not.toEqual(routineReviewKey(host, { ...binding, createdAt: task.lastRunAt }, issue));
  const recovered = botWatchOutcome(
    {
      ...task,
      matterWatch: { ...check, checkedAt: "2026-12-14T09:00:00Z" },
      matterIncident: {
        ...matterIncident,
        observedAt: "2026-12-13T09:00:00Z",
        count: 2,
        recoveredAt: "2026-12-14T09:00:00Z",
      },
    },
    format,
    mFallback,
  )!;
  expect(recovered.failed).toBe(false);
  expect(recovered.label).toBe("Check recovered");
  expect(recovered.details).toMatch(/^2026-12-14 · Gmail check failed ×2 · 2026-12-12/);
  expect(routineReviewKey(host, binding, recovered.issues[0]!)).toEqual(key);
  const recurrence = botWatchOutcome(
    { ...task, matterWatch, matterIncident: { ...matterIncident, id: "again" } },
    format,
    mFallback,
  )!;
  expect(routineReviewKey(host, binding, recurrence.issues[0]!)).not.toEqual(key);
});

it("requires a new review when an unconfirmed turn settles as failed", () => {
  const key = (status: "stale" | "failed") => {
    const matterWatch = { ...check, lastTurn: { ...problem, status } };
    const outcome = botWatchOutcome({ ...task, matterWatch }, format, mFallback)!;
    return routineReviewKey(host, binding, outcome.issues[0]!);
  };
  expect(key("stale")).not.toEqual(key("failed"));
});
