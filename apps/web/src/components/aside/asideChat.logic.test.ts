import { MessageId, ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { mergeAsideRows } from "./asideChat.logic";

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
