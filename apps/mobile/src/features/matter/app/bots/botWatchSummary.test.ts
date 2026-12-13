import { MessageId, ProjectId, RunId, ScheduledTaskId, ThreadId } from "@t3tools/contracts";
import { mFallback } from "gt-react-native";
import { expect, it } from "vite-plus/test";

import {
  botWatchSummary,
  routineDate,
  routineNext,
  routineOriginalAvailable,
  routineReviewKey,
} from "./botWatchSummary";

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
  id: ScheduledTaskId.make("morning"),
  createdAt: "2026-12-01T09:00:00Z",
  projectId: ProjectId.make("bot-project"),
  threadId: problem.threadId,
  updatedAt: "2026-12-12T09:30:00Z",
  lastRunError: null,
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

const missed = {
  id: "occurrence",
  kind: "missed",
  occurredAt: "2026-12-12T09:00:00Z",
  observedAt: "2026-12-12T09:30:00Z",
  count: 1,
  recoveredAt: null,
} as const;

it("uses the missed slot even without a turn and never dates a legacy warning with the previous run", () => {
  const failed = { ...task, lastRunStatus: "failed", lastRunError: "Scheduler error" } as const;
  const first = botWatchSummary({ ...failed, lastRunAt: null, matterIncident: missed }, mFallback);
  expect(first.problems).toMatchObject([
    { kind: "missed", at: missed.occurredAt, detail: failed.lastRunError },
  ]);
  expect(first.problem).toBeUndefined();

  const lastTurn = { ...problem, status: "completed", startedAt: task.lastRunAt } as const;
  const withReply = { ...failed, matterWatch: { ...check, lastTurn } };
  const legacy = botWatchSummary(withReply, mFallback);
  expect(legacy.problems).toMatchObject([
    { kind: "scheduler", at: null, detail: failed.lastRunError },
  ]);
  expect(legacy.summary).toContain("Reply completed");
  expect(routineReviewKey("host", "bot", task, legacy.problems[0]!)).toBeNull();
  expect(
    botWatchSummary({ ...withReply, matterIncident: missed }, mFallback).problems,
  ).toHaveLength(1);
  expect(
    botWatchSummary(
      { ...withReply, matterWatch: { ...check, lastTurn: { ...lastTurn, status: "accepted" } } },
      mFallback,
    ).summary,
  ).toContain("Scheduler error");
});

it("keeps the failed check separate from the original failed reply and scopes review to its series", () => {
  const incident = { ...missed, kind: "gmail_check_failed", count: 2 } as const;
  const watch = { ...check, lastProblem: problem, failures: 2, error: "Reader unavailable" };
  const result = botWatchSummary(
    { ...task, matterIncident: incident, matterWatch: watch },
    mFallback,
  );
  expect(result.problems).toMatchObject([
    { kind: "gmail_check_failed", at: incident.observedAt, detail: watch.error },
    { kind: "turn", at: problem.startedAt, turn: problem },
  ]);
  expect(result.problem?.messageId).toBe(problem.messageId);
  const key = routineReviewKey("host", "bot", task, result.problems[0]!);
  expect(key).toContain(incident.id);
  expect(key).not.toContain(watch.error);
  expect(key).not.toBe(routineReviewKey("other", "bot", task, result.problems[0]!));
  expect(key).not.toBe(routineReviewKey("host", "other", task, result.problems[0]!));
  expect(key).not.toBe(
    routineReviewKey(
      "host",
      "bot",
      { ...task, id: ScheduledTaskId.make("other") },
      result.problems[0]!,
    ),
  );
  expect(key).not.toBe(
    routineReviewKey("host", "bot", { ...task, createdAt: task.updatedAt }, result.problems[0]!),
  );
  expect(key).not.toBe(routineReviewKey("host", "bot", task, result.problems[1]!));

  const recovered = { ...incident, count: 3, recoveredAt: "2026-12-12T10:30:00Z" };
  const closed = botWatchSummary(
    { ...task, matterWatch: check, matterIncident: recovered },
    mFallback,
  );
  expect(routineReviewKey("host", "bot", task, closed.problems[0]!)).toBe(key);
  expect(closed.summary).toContain(
    `Check recovered · ${routineDate(recovered.recoveredAt)} · Gmail check failed ×3`,
  );
  const again = botWatchSummary(
    { ...task, matterWatch: watch, matterIncident: { ...incident, id: "again" } },
    mFallback,
  );
  expect(routineReviewKey("host", "bot", task, again.problems[0]!)).not.toBe(key);
});

it("requires fresh review on settlement and never offers a reserved message after failed dispatch", () => {
  const outcome = (status: "stale" | "failed" | "dispatch_failed") =>
    botWatchSummary(
      { ...task, matterWatch: { ...check, lastTurn: { ...problem, status } } },
      mFallback,
    );
  expect(outcome("failed").problems[0]?.id).not.toEqual(outcome("stale").problems[0]?.id);
  expect(outcome("dispatch_failed").problem).toBeUndefined();
  expect(outcome("dispatch_failed").problems).toHaveLength(1);
});

it("distinguishes a consumed Once from a future slot, a pause and a watch check", () => {
  const once = {
    schedule: { type: "once", runAt: task.lastRunAt },
    enabled: true,
    nextRunAt: null,
  } as const;
  expect(routineNext(once, true, mFallback)).toBe("No further run scheduled");
  const future = { ...once, nextRunAt: missed.observedAt };
  expect(routineNext(future, true, mFallback)).toContain(routineDate(future.nextRunAt));
  expect(routineNext(future, false, mFallback)).toBe("Bot paused");
  expect(routineNext({ ...future, enabled: false }, true, mFallback)).toBe("Paused");
  expect(
    routineNext(
      {
        ...future,
        schedule: { type: "interval", everyMs: 900000 },
        matterTrigger: { type: "watch", url: "https://example.org", extract: { kind: "page" } },
      },
      true,
      mFallback,
    ),
  ).toContain("Next check");
});

it("only reveals the original user prompt and never assumes a missing stale message was sent", () => {
  const turn = { ...problem, runId: RunId.make("original-run") };
  const message = {
    id: turn.messageId,
    threadId: problem.threadId,
    scheduledTaskId: task.id,
    role: "user",
    runId: turn.runId,
  } as const;
  expect(routineOriginalAvailable(task, turn, message, false)).toBe(true);
  expect(
    routineOriginalAvailable(
      task,
      turn,
      { ...message, scheduledTaskId: ScheduledTaskId.make("other") },
      true,
    ),
  ).toBe(false);
  expect(
    routineOriginalAvailable(task, turn, { ...message, runId: RunId.make("later") }, true),
  ).toBe(false);
  expect(routineOriginalAvailable(task, turn, undefined, false)).toBe(false);
  expect(routineOriginalAvailable(task, turn, undefined, true)).toBe(true);
  expect(routineOriginalAvailable(task, { ...problem, status: "stale" }, undefined, true)).toBe(
    false,
  );
});
