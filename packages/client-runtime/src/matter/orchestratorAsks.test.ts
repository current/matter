import { type MatterOrchestratorAsk, MessageId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  groupMatterAsks,
  matterAskFirstLine,
  parseMatterOrchestrateCommand,
} from "./orchestratorAsks.ts";

const ask = (
  messageId: string,
  state: MatterOrchestratorAsk["state"],
  createdAt: string,
): MatterOrchestratorAsk => ({
  messageId: MessageId.make(messageId),
  threadId: ThreadId.make("t"),
  text: messageId,
  state,
  taskId: null,
  childThreadId: null,
  note: null,
  remindedAt: null,
  createdAt,
  updatedAt: createdAt,
});

describe("groupMatterAsks", () => {
  it("leads with what waits on the user and folds closed asks", () => {
    const groups = groupMatterAsks([
      ask("a", "delegated", "2026-01-01T00:00:00Z"),
      ask("b", "done", "2026-01-01T00:01:00Z"),
      ask("c", "open", "2026-01-01T00:02:00Z"),
      ask("d", "waiting_on_user", "2026-01-01T00:03:00Z"),
      ask("e", "dropped", "2026-01-01T00:04:00Z"),
    ]);
    expect(groups.open.map((item) => item.messageId)).toEqual(["d", "c", "a"]);
    expect(groups.closed.map((item) => item.messageId)).toEqual(["e", "b"]);
  });
});

describe("matterAskFirstLine", () => {
  it("keeps the first line and clips it", () => {
    expect(matterAskFirstLine("  Fix the build\nthen ship")).toBe("Fix the build");
    expect(matterAskFirstLine("x".repeat(100), 10)).toBe(`${"x".repeat(9)}…`);
  });
});

describe("parseMatterOrchestrateCommand", () => {
  it("turns Orchestrate on or off, and sends what follows", () => {
    expect(parseMatterOrchestrateCommand("/orchestrate")).toEqual({ enabled: true, prompt: null });
    expect(parseMatterOrchestrateCommand(" /Orchestrate off ")).toEqual({
      enabled: false,
      prompt: null,
    });
    expect(parseMatterOrchestrateCommand("/orchestrate port the parser\nto Rust")).toEqual({
      enabled: true,
      prompt: "port the parser\nto Rust",
    });
    expect(parseMatterOrchestrateCommand("/orchestrated")).toBeNull();
    expect(parseMatterOrchestrateCommand("please /orchestrate")).toBeNull();
  });
});
