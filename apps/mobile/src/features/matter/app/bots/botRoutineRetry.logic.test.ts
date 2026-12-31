import { EnvironmentId, MessageId, RunId, ScheduledTaskId } from "@t3tools/contracts/baseSchemas";
import { matterBotMainThreadId } from "@t3tools/contracts/matterNativeBots";
import { expect, it, vi } from "vite-plus/test";

import { createRoutineRetry, routineRetry, type RetryView } from "./botRoutineRetry.logic";

const send = vi.hoisted(() => vi.fn<typeof import("../api/matterBots").matterBotsRequest>());
vi.mock("../api/matterBots", () => ({
  matterBotsRequest: send,
  isMatterBotsRequestError: (value: unknown) => value instanceof Error && "status" in value,
}));

const source = {
  environmentId: EnvironmentId.make("host"),
  botId: "crew/bot",
  taskId: ScheduledTaskId.make("watch"),
  messageId: MessageId.make("original"),
};
const problem = {
  threadId: matterBotMainThreadId(source.botId),
  messageId: source.messageId,
  runId: RunId.make("first"),
  status: "failed",
  startedAt: "2026-12-10T09:00:00Z",
} as const;
const watch = {
  lastProblem: problem,
  checkedAt: problem.startedAt,
  changedAt: problem.startedAt,
  failures: 0,
  preview: null,
  error: null,
} as const;
const ready = {
  ...source,
  status: "ready",
  text: "  # exact\n[link](https://example.org)\n",
  reviewKey: "a".repeat(64),
};
const recorded = {
  ...source,
  status: "recorded",
  turn: {
    ...problem,
    startedAt: "2026-12-10T09:05:00Z",
    runId: null,
    status: "dispatching",
    messageId: MessageId.make("retry"),
  },
} as const;

function open() {
  send.mockReset();
  let view: RetryView = { status: "idle" };
  const current = vi.fn(() => true);
  const refresh = vi.fn();
  const flow = createRoutineRetry(
    { ...source, runId: problem.runId },
    view,
    (next) => {
      view = next;
    },
    current,
    refresh,
  );
  const close = flow.mount();
  return { ...flow, current, refresh, close, view: () => view };
}

it("requires the advertised watch failure and its exact Main turn", () => {
  const retry = { sourceMessageId: problem.messageId };
  const task = {
    botId: source.botId,
    threadId: problem.threadId,
    schedule: { type: "interval", everyMs: 1800000 },
    matterTrigger: { type: "gmail", email: "bot@example.com" },
    matterWatch: { ...watch, retry },
  } as const;
  expect(routineRetry(task, source.botId, problem)).toEqual(retry);
  expect(routineRetry({ ...task, matterWatch: watch }, source.botId, problem)).toBeNull();
  expect(
    routineRetry(
      { ...task, matterWatch: { ...watch, retry: { sourceMessageId: recorded.turn.messageId } } },
      source.botId,
      problem,
    ),
  ).toBeNull();
  expect(
    routineRetry(task, source.botId, { ...problem, messageId: recorded.turn.messageId }),
  ).toBeNull();
  expect(
    routineRetry({ ...task, threadId: matterBotMainThreadId("other") }, source.botId, problem),
  ).toBeNull();
  const interrupted = { ...problem, status: "interrupted" } as const;
  const page = {
    ...task,
    matterTrigger: { type: "watch", url: "https://example.org", extract: { kind: "page" } },
    matterWatch: { ...watch, lastProblem: interrupted, retry: { ...retry, turn: recorded.turn } },
  } as const;
  expect(routineRetry(page, source.botId, interrupted)?.turn).toEqual(recorded.turn);
  const stale = { ...problem, status: "stale" } as const;
  expect(
    routineRetry(
      { ...task, matterWatch: { ...watch, retry, lastProblem: stale } },
      source.botId,
      stale,
    ),
  ).toBeNull();
});

it("retires cancelled and consumed approvals even if a second review has the same text and key", async () => {
  const flow = open();
  send.mockResolvedValueOnce(ready).mockResolvedValueOnce(ready).mockResolvedValueOnce(recorded);
  const idle = flow.view();
  await Promise.all([flow.request(idle), flow.request(idle)]);
  const cancelled = flow.view();
  expect(cancelled).toEqual({ status: "ready", text: ready.text });
  flow.cancel(cancelled);
  await flow.request(flow.view());
  flow.cancel(cancelled);
  await flow.request(cancelled);
  expect(send).toHaveBeenCalledTimes(2);
  const reviewed = flow.view();
  await Promise.all([flow.request(reviewed), flow.request(reviewed)]);
  await flow.request(reviewed);
  await flow.request(flow.view());
  expect(send.mock.calls.map(([, input]) => input.body)).toEqual([
    { ...source, action: "review" },
    { ...source, action: "review" },
    { ...source, action: "retry", reviewKey: ready.reviewKey },
  ]);
  expect(send.mock.calls[2]?.[1].path).toBe("/api/mattr/native-bots/crew%2Fbot/routines/retry");
  expect(flow.view()).toEqual(recorded);
  expect(flow.refresh).toHaveBeenCalledOnce();
  flow.close();
});

it("rechecks authority at send and ignores responses and callbacks after leaving", async () => {
  const flow = open();
  send.mockResolvedValueOnce(ready).mockResolvedValueOnce(ready).mockResolvedValueOnce(recorded);
  await flow.request(flow.view());
  const review = flow.view();
  flow.current.mockReturnValue(false);
  await flow.request(review);
  expect(send).toHaveBeenCalledOnce();
  flow.current.mockReturnValue(true);
  await flow.request(review);
  expect(send).toHaveBeenCalledOnce();
  await flow.request(flow.view());
  const pending = flow.request(flow.view());
  const input = send.mock.calls[2]![1];
  expect(input.allowed?.()).toBe(true);
  flow.current.mockReturnValue(false);
  expect(input.allowed?.()).toBe(false);
  flow.close();
  flow.current.mockReturnValue(true);
  expect(input.signal?.aborted).toBe(true);
  expect(input.allowed?.()).toBe(false);
  await pending;
  await flow.request(review);
  expect(flow.view().status).toBe("sending");
  expect(flow.refresh).not.toHaveBeenCalled();
  expect(send).toHaveBeenCalledTimes(3);
});

it("checks a lost receipt with a read-only review and never restarts a failed retry", async () => {
  const flow = open();
  const failed = {
    ...recorded,
    turn: { ...recorded.turn, status: "failed", runId: RunId.make("second") },
  };
  send
    .mockResolvedValueOnce(ready)
    .mockRejectedValueOnce(new Error("lost"))
    .mockResolvedValueOnce(failed);
  await flow.request(flow.view());
  const reviewed = flow.view();
  await flow.request(reviewed);
  expect(flow.view().status).toBe("uncertain");
  await flow.request(reviewed);
  await flow.request(flow.view());
  expect(send.mock.calls[2]?.[1].body).toEqual({ ...source, action: "review" });
  expect(flow.view()).toEqual(failed);
  await flow.request(flow.view());
  expect(send).toHaveBeenCalledTimes(3);
  flow.close();
});

it("rejects a crossed review, wrong Main, and a conflict without offering confirmation", async () => {
  const flow = open();
  send
    .mockResolvedValueOnce({ ...ready, messageId: "other" })
    .mockResolvedValueOnce({ ...recorded, turn: { ...recorded.turn, threadId: "other" } })
    .mockRejectedValueOnce(Object.assign(new Error("changed"), { status: 409 }));
  await flow.request(flow.view());
  expect(flow.view().status).toBe("error");
  await flow.request(flow.view());
  expect(flow.view().status).toBe("error");
  await flow.request(flow.view());
  expect(flow.view().status).toBe("unavailable");
  flow.close();
});
