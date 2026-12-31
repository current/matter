import { EnvironmentId, MessageId, RunId } from "@t3tools/contracts/baseSchemas";
import {
  matterBotMainThreadId,
  matterBotTopicThreadId,
  type MatterBotAssignment,
} from "@t3tools/contracts/matterNativeBots";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { watchBotAssignments } from "./botAssignments";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const botId = "bbd209fb-6001-47b9-8fb5-40710ec44ae2";
const source = {
  environmentId: EnvironmentId.make("studio"),
  threadId: matterBotTopicThreadId("brief"),
  botId: "64a74d32-f02e-4946-8b7d-bd7e4e32f47f",
  session: "first",
};
const receipt: MatterBotAssignment = {
  id: "8c447f36-d1c4-4b38-9838-60c95ab02fae",
  sourceThreadId: source.threadId,
  sourceMessageId: MessageId.make("question"),
  sourceRunId: RunId.make("asking"),
  botId,
  name: "Lee",
  handle: "lee",
  threadId: matterBotMainThreadId(botId),
  messageId: MessageId.make("target-message"),
  status: "completed",
  answer: "The launch is Friday.",
  createdAt: "2026-12-11T10:00:00Z",
};
const page = {
  environmentId: source.environmentId,
  threadId: source.threadId,
  botId: source.botId,
  assignments: [receipt],
};

it("discards an in-flight answer on a session change or when the source chat closes", async () => {
  for (const change of ["session", "chat"]) {
    let session = source.session;
    const request = Promise.withResolvers<unknown>();
    const publish = vi.fn();
    const read = vi.fn((_signal: AbortSignal) => request.promise);
    const stop = watchBotAssignments(source, read, () => session, publish);
    if (change === "session") session = "replacement";
    else {
      stop();
      expect(read.mock.calls[0]?.[0].aborted).toBe(true);
    }
    request.resolve(page);
    await request.promise;
    expect(publish).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    stop();
  }
});

it("keeps namesakes on other hosts, sibling topics, wrong targets and old hosts quiet", async () => {
  const other = matterBotTopicThreadId("other");
  for (const response of [
    { ...page, environmentId: EnvironmentId.make("other") },
    { ...page, botId },
    { ...page, threadId: other },
    { ...page, assignments: [{ ...receipt, sourceThreadId: other }] },
    { ...page, assignments: [{ ...receipt, threadId: other }] },
    new Error("404"),
    null,
  ]) {
    const publish = vi.fn();
    const stop = watchBotAssignments(
      source,
      async () => {
        if (response instanceof Error) throw response;
        return response;
      },
      () => source.session,
      publish,
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(publish).toHaveBeenCalledExactlyOnceWith([]);
    expect(vi.getTimerCount()).toBe(0);
    stop();
  }
});

it("backs off while pending, shows only the completed answer at its original message, then stops", async () => {
  const read = vi
    .fn<() => Promise<unknown>>()
    .mockResolvedValueOnce({ ...page, assignments: [{ ...receipt, status: "queued" }] })
    .mockResolvedValueOnce({ ...page, assignments: [{ ...receipt, status: "waiting" }] })
    .mockResolvedValue(page);
  const publish = vi.fn();
  const stop = watchBotAssignments(source, read, () => source.session, publish);
  await vi.advanceTimersByTimeAsync(0);
  expect(publish).toHaveBeenLastCalledWith([{ ...receipt, status: "queued", answer: null }]);
  await vi.advanceTimersByTimeAsync(3_000);
  expect(publish).toHaveBeenLastCalledWith([{ ...receipt, status: "waiting", answer: null }]);
  await vi.advanceTimersByTimeAsync(3_000);
  expect(read).toHaveBeenCalledTimes(2);
  await vi.advanceTimersToNextTimerAsync();
  expect(publish).toHaveBeenLastCalledWith([receipt]);
  expect(vi.getTimerCount()).toBe(0);
  stop();
});
