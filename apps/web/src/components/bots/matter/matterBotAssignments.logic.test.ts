import { EnvironmentId, MessageId, RunId } from "@t3tools/contracts/baseSchemas";
import {
  matterBotMainThreadId,
  matterBotTopicThreadId,
  type MatterBotAssignment,
} from "@t3tools/contracts/matterNativeBots";
import { expect, it } from "vite-plus/test";

import { assignmentPending, assignmentsForChat } from "./matterBotAssignments.logic";

const environmentId = EnvironmentId.make("studio");
const botId = "f7cdbe6b-035b-463a-8465-d9c3d10491ba";
const targetId = "36edac5f-32d9-4869-b208-2e5c7bc87161";
const threadId = matterBotTopicThreadId("894aceae-2ebd-4cfb-90d3-44bd24516231");
const chat = { threadRef: { environmentId, threadId }, botId, sessionId: "first" };
const completed = {
  id: "5a0ad27a-cc17-42a3-a4d1-a0c3e15666c4",
  sourceThreadId: threadId,
  sourceRunId: RunId.make("request"),
  sourceMessageId: MessageId.make("question"),
  botId: targetId,
  name: "Scout",
  handle: "scout",
  threadId: matterBotMainThreadId(targetId),
  messageId: MessageId.make("target-message"),
  status: "completed",
  answer: "Three routes are open.",
  createdAt: "2026-12-12T13:00:00.000Z",
} satisfies MatterBotAssignment;
const result = { ...chat.threadRef, botId, sessionId: chat.sessionId, assignments: [completed] };

it("drops a late assignment read after a session, computer, bot or direct chat change", () => {
  expect(assignmentsForChat({ ...chat, sessionId: "next" }, result)).toEqual([]);
  expect(
    assignmentsForChat(chat, { ...result, environmentId: EnvironmentId.make("laptop") }),
  ).toEqual([]);
  expect(assignmentsForChat(chat, { ...result, botId: targetId })).toEqual([]);
  expect(assignmentsForChat(chat, { ...result, threadId: matterBotMainThreadId(botId) })).toEqual(
    [],
  );
  expect(
    assignmentsForChat(chat, {
      ...result,
      assignments: [
        { ...completed, sourceThreadId: matterBotMainThreadId(botId) },
        { ...completed, threadId: matterBotMainThreadId(botId) },
      ],
    }),
  ).toEqual([]);
});

it("shows only final answers and links back to the assigned bot’s exact message on this computer", () => {
  const rows = assignmentsForChat(chat, result);
  expect(rows).toMatchObject([
    {
      answer: completed.answer,
      target: { environmentId, threadId: completed.threadId, messageId: completed.messageId },
    },
  ]);
  expect(rows.some(assignmentPending)).toBe(false);
  for (const status of [
    "queued",
    "running",
    "waiting",
    "cancelled",
    "failed",
    "interrupted",
    "unavailable",
  ] as const) {
    const other = assignmentsForChat(chat, { ...result, assignments: [{ ...completed, status }] });
    expect(other[0]?.answer).toBeNull();
    expect(other.some(assignmentPending)).toBe(["queued", "running", "waiting"].includes(status));
    if (status === "unavailable") expect(other[0]?.target).toBeNull();
  }
});
