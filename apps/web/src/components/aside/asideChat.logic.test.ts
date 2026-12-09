import { MessageId, ThreadId, TurnItemId, type OrchestrationV2TurnItem } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  ASIDE_ACTIVE_POLL_MS,
  ASIDE_IDLE_POLL_MS,
  asideAnswerPrompt,
  asidePendingUserInput,
  asideSendMode,
  asideTranscriptPollDelay,
  mergeAsideRows,
} from "./asideChat.logic";

const threadId = ThreadId.make("aside:s_logic");
const time = DateTime.makeUnsafe("2026-12-09T09:00:00.000Z");

const assistant = (id: string, text: string): OrchestrationV2TurnItem => ({
  id: TurnItemId.make(id),
  threadId,
  runId: null,
  nodeId: null,
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  ordinal: 0,
  status: "completed",
  title: null,
  startedAt: time,
  completedAt: time,
  updatedAt: time,
  type: "assistant_message",
  messageId: MessageId.make(`m-${id}`),
  text,
  streaming: false,
});

describe("asideSendMode", () => {
  it("starts a turn on an idle or failed chat", () => {
    expect(asideSendMode("idle", false)).toBe("resume");
    expect(asideSendMode("failed", true)).toBe("resume");
  });

  it("queues while running unless the user interrupts", () => {
    expect(asideSendMode("running", false)).toBe("queue");
    expect(asideSendMode("running", true)).toBe("steer");
  });

  it("answers a waiting question by steering", () => {
    expect(asideSendMode("needs_input", false)).toBe("steer");
  });
});

describe("asideTranscriptPollDelay", () => {
  it("polls fast while a turn runs, waits on the user, or just after a send", () => {
    expect(asideTranscriptPollDelay("running", false)).toBe(ASIDE_ACTIVE_POLL_MS);
    expect(asideTranscriptPollDelay("needs_input", false)).toBe(ASIDE_ACTIVE_POLL_MS);
    expect(asideTranscriptPollDelay("idle", true)).toBe(ASIDE_ACTIVE_POLL_MS);
    expect(asideTranscriptPollDelay("idle", false)).toBe(ASIDE_IDLE_POLL_MS);
  });
});

describe("mergeAsideRows", () => {
  const first = [assistant("a", "Hi"), assistant("b", "Hel")];

  it("keeps the rows when the rev is unchanged", () => {
    const rows = mergeAsideRows(null, { unchanged: false, turnItems: first });
    expect(mergeAsideRows(rows, { unchanged: true, turnItems: [] })).toBe(rows);
  });

  it("keeps unchanged rows' identity and replaces the ones that moved", () => {
    const rows = mergeAsideRows(null, { unchanged: false, turnItems: first });
    const next = mergeAsideRows(rows, {
      unchanged: false,
      turnItems: [assistant("a", "Hi"), assistant("b", "Hello"), assistant("c", "!")],
    });
    expect(next[0]).toBe(rows[0]);
    expect(next[1]).not.toBe(rows[1]);
    expect(next.map((row) => [row.position, row.item.id])).toEqual([
      [0, "a"],
      [1, "b"],
      [2, "c"],
    ]);
    expect(mergeAsideRows(next, { unchanged: false, turnItems: next.map((row) => row.item) })).toBe(
      next,
    );
  });
});

describe("asideAnswerPrompt", () => {
  const pending = asidePendingUserInput(
    {
      toolCallId: "call_1",
      questions: [
        {
          header: "Store",
          question: "Which store?",
          options: [
            { label: "Target", description: null },
            { label: "Costco", description: "Cheaper in bulk" },
          ],
        },
        { header: null, question: "Delivery date?", options: [] },
      ],
    },
    "2026-12-09T09:00:00.000Z",
  );
  const [store, date] = pending.questions;

  it("waits until every question is answered", () => {
    expect(asideAnswerPrompt(pending, { [store!.id]: { selectedOptionValues: ["Costco"] } })).toBe(
      null,
    );
  });

  it("joins one line per question with the chosen label or typed text", () => {
    expect(
      asideAnswerPrompt(pending, {
        [store!.id]: { selectedOptionValues: ["Costco"] },
        [date!.id]: { customAnswer: " Friday " },
      }),
    ).toBe("Which store?: Costco\nDelivery date?: Friday");
  });

  it("sends the bare answer to a single question", () => {
    const single = asidePendingUserInput(
      {
        toolCallId: "call_2",
        questions: [
          { header: null, question: "Go?", options: [{ label: "Yes", description: null }] },
        ],
      },
      "2026-12-09T09:00:00.000Z",
    );
    expect(
      asideAnswerPrompt(single, { [single.questions[0]!.id]: { selectedOptionValues: ["Yes"] } }),
    ).toBe("Yes");
  });
});
