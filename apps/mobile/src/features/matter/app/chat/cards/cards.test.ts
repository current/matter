import {
  RunId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { m } from "../../../../../i18n/messages";
import { approvalLayout, approvalOptions, approvalOutcome } from "./approvalOptions";
import { chatAiStatusPhase } from "./chatAiStatus";
import { subagentBatch } from "./subagentBatch";

const at = DateTime.makeUnsafe("2026-12-02T10:00:00.000Z");
const threadId = ThreadId.make("thread");
const base = (id: string, status: OrchestrationV2TurnItem["status"] = "completed") => ({
  id: TurnItemId.make(id),
  threadId,
  runId: RunId.make("run"),
  nodeId: null,
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  ordinal: 1,
  status,
  title: null,
  startedAt: at,
  completedAt: at,
  updatedAt: at,
});

const entries = (items: ReadonlyArray<OrchestrationV2TurnItem>) =>
  items.map((item, position): OrchestrationV2ProjectedTurnItem => ({
    position,
    visibility: "local",
    sourceThreadId: threadId,
    sourceItemId: item.id,
    item,
  }));

// Only the type matters to these rules.
const user = (id: string) =>
  ({ ...base(id), type: "user_message", text: "Go" }) as unknown as OrchestrationV2TurnItem;

const command = (
  id: string,
  status: OrchestrationV2TurnItem["status"],
): OrchestrationV2TurnItem => ({
  ...base(id, status),
  type: "command_execution",
  input: "vp test run",
});

const subagent = (id: string, status: OrchestrationV2TurnItem["status"]) =>
  ({
    ...base(id, status),
    type: "subagent",
    subagentId: id,
    driver: "claudeAgent",
    providerInstanceId: null,
    childThreadId: null,
    prompt: "Look",
  }) as unknown as OrchestrationV2TurnItem;

const resolve = m;

describe("approvalOptions", () => {
  it("offers Allow, Allow for This Chat and Deny when the provider names none", () => {
    expect(approvalOptions(undefined, resolve).map((option) => option.decision)).toEqual([
      "accept",
      "acceptForSession",
      "decline",
    ]);
  });

  it("lays one refusal and one accept out as a pair, anything else as a stack", () => {
    expect(
      approvalLayout([
        { decision: "accept", label: "Yes" },
        { decision: "decline", label: "No" },
      ]).kind,
    ).toBe("pair");
    const stack = approvalLayout(approvalOptions(undefined, resolve));
    expect(stack.kind === "stack" && stack.options.at(-1)?.decision).toBe("decline");
  });

  it("reads a settled request's outcome", () => {
    expect(approvalOutcome({ status: "resolved", decision: "acceptForSession" })).toBe("allowed");
    expect(approvalOutcome({ status: "resolved", decision: "cancel" })).toBe("denied");
    expect(approvalOutcome({ status: "expired" })).toBe("expired");
    expect(approvalOutcome(null)).toBe("closed");
  });
});

describe("chatAiStatusPhase", () => {
  it("names the running tool of the live turn", () => {
    expect(
      chatAiStatusPhase(entries([user("u"), command("c", "running")]), { awaitingUser: false }),
    ).toBe("running");
  });

  it("thinks when nothing runs, and asks for input while a request waits", () => {
    const turn = entries([command("old", "running"), user("u"), command("c", "completed")]);
    expect(chatAiStatusPhase(turn, { awaitingUser: false })).toBe("thinking");
    expect(chatAiStatusPhase(turn, { awaitingUser: true })).toBe("input");
  });
});

describe("subagentBatch", () => {
  const turn = entries([
    user("u"),
    subagent("a", "running"),
    subagent("b", "completed"),
    command("c", "completed"),
    subagent("d", "running"),
  ]);

  it("gives the first of two or more subagents in a row their statuses", () => {
    expect(subagentBatch(turn, "a")).toEqual(["running", "completed"]);
    expect(subagentBatch(turn, "b")).toBeNull();
  });

  it("leaves a lone subagent without a summary", () => {
    expect(subagentBatch(turn, "d")).toBeNull();
  });
});
