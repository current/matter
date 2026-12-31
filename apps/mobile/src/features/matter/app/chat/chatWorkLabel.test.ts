import { RunId, ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { mSource as m } from "gt-react-native";
import { chatWorkLabel } from "./chatWorkLabel";

const at = DateTime.makeUnsafe("2026-12-02T10:00:00.000Z");
const base = {
  id: TurnItemId.make("item"),
  threadId: ThreadId.make("thread"),
  runId: RunId.make("run"),
  nodeId: null,
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  ordinal: 1,
  status: "completed" as const,
  title: null,
  startedAt: at,
  completedAt: at,
  updatedAt: at,
};

describe("chatWorkLabel", () => {
  it("shows the command a step ran, even without a title", () => {
    const item: OrchestrationV2TurnItem = {
      ...base,
      type: "command_execution",
      input: "vp test run",
    };
    expect(chatWorkLabel(item, "/repo", m)).toBe("vp test run");
  });

  it("shows changed files relative to the chat's folder", () => {
    const item: OrchestrationV2TurnItem = {
      ...base,
      type: "file_change",
      fileName: "/repo/src/math.ts",
    };
    expect(chatWorkLabel(item, "/repo/", m)).toBe("src/math.ts");
  });

  it("reads finished reasoning as a past step", () => {
    const item: OrchestrationV2TurnItem = {
      ...base,
      type: "reasoning",
      text: "Weighing it",
      streaming: false,
    };
    expect(chatWorkLabel(item, null, m)).toBe("Thought");
  });
});
