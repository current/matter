import type { MatterTimelineRowState } from "@t3tools/client-runtime/matter/timeline-feed";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import { describe, expect, it } from "vite-plus/test";

import { mSource as m } from "gt-react-native";
import {
  chatPreview,
  latestReplyFrom,
  shellRunningSubagentCount,
  type ChatPreviewShell,
} from "./chatPreview";
import { chatPreviewText, chatStateWord } from "./chatPreviewText";

function shell(overrides: Partial<Record<keyof ChatPreviewShell, unknown>> = {}): ChatPreviewShell {
  return {
    latestRun: { runId: "run-1", status: "completed" },
    runtime: null,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    ...overrides,
  } as unknown as ChatPreviewShell;
}

const idle: MatterTimelineRowState = { tone: "idle", age: "1h" };
const running: MatterTimelineRowState = { tone: "running", elapsed: "2m" };
const preview = (
  state: MatterTimelineRowState,
  thread: ChatPreviewShell | undefined = shell(),
  reply: { runId: string; text: string } | null = null,
) => chatPreview({ state, item: {}, shell: thread, reply });

describe("chatPreview", () => {
  it("names every state with the Mac Timeline's word", () => {
    const word = (state: MatterTimelineRowState) => chatStateWord(preview(state), m);
    expect(word({ tone: "needs", kind: "approval", age: "1m" })).toBe("Approval");
    expect(word({ tone: "needs", kind: "input", age: "1m" })).toBe("Question");
    expect(word({ tone: "needs", kind: "request", age: "1m" })).toBe("Guest");
    expect(word({ tone: "needs", kind: "subagent", age: "1m" })).toBe("Subagent");
    expect(word({ tone: "needs", kind: "limited", age: "1m" })).toBe("Usage limit");
    expect(word({ tone: "needs", kind: "decision", age: "1m", count: 2 })).toBe("2 decisions");
    expect(word({ tone: "background", elapsed: "1m" })).toBe("Waiting");
    expect(word(running)).toBe("Working");
    expect(word(idle)).toBeNull();
  });

  it("says a machine is out of reach in place of what waits there", () => {
    const away = chatPreview({
      state: idle,
      item: { machineAway: true },
      shell: shell(),
      reply: null,
      machine: "Studio",
    });
    expect(away).toEqual({ kind: "away", machine: "Studio" });
    expect(chatStateWord(away, m)).toBe("Disconnected");
  });

  it("says a run is setting up, or has gone quiet, instead of Working", () => {
    const run = (item: Parameters<typeof chatPreview>[0]["item"], quietFor: string | null) =>
      chatPreviewText(
        chatPreview({ state: running, item, shell: shell(), reply: null, quietFor }),
        m,
      );
    expect(run({ preparing: true }, null)).toBe("Setting up");
    expect(run({ preparing: true, preparingWorktree: true }, null)).toBe("Setting up worktree");
    expect(run({}, "6m")).toBe("No activity");
  });

  it("respects explicit runningSubagentCount=0 over stale pending tasks", () => {
    expect(
      shellRunningSubagentCount(
        shell({
          runningSubagentCount: 0,
          pendingBackgroundTasks: [{ taskId: "s1", kind: "subagent" }],
        }),
      ),
    ).toBe(0);
    expect(
      shellRunningSubagentCount(
        shell({
          pendingBackgroundTasks: [
            { taskId: "s1", kind: "subagent" },
            { taskId: "c1", kind: "command" },
          ],
        }),
      ),
    ).toBe(1);
  });

  it("gives an unread failure its reason, and none once it was seen", () => {
    const failed = shell({
      latestRun: { runId: "run-1", status: "failed" },
      runtime: { status: "failed", lastError: "\n  Provider exited (code 1)\nstack…" },
    });
    const unseen = preview({ tone: "failed", age: "1m" }, failed);
    expect(unseen.kind).toBe("failed");
    expect(chatPreviewText(unseen, m)).toBe("Failed · Provider exited (code 1)");
    expect(preview(idle, failed)).toEqual({ kind: "none" });
  });

  it("puts a ready plan, then the read reply of the latest run, else no second line", () => {
    expect(preview(idle, shell({ hasActionableProposedPlan: true })).kind).toBe("plan");
    expect(preview(idle, shell(), { runId: "run-1", text: "Added clamp." })).toEqual({
      kind: "reply",
      text: "Added clamp.",
    });
    expect(preview(idle, shell(), { runId: "run-0", text: "Older." })).toEqual({ kind: "none" });
    expect(preview(idle, shell({ latestRun: null }))).toEqual({ kind: "none" });
    expect(preview(idle, shell({ latestRun: { runId: "run-1", status: "interrupted" } }))).toEqual({
      kind: "none",
    });
  });
});

describe("latestReplyFrom", () => {
  const message = (overrides: Record<string, unknown>) => ({
    item: {
      type: "assistant_message",
      runId: "run-1",
      text: "",
      streaming: false,
      ...overrides,
    } as unknown as OrchestrationV2TurnItem,
  });

  it("takes the newest finished answer as one plain line", () => {
    const rows = [
      message({ runId: "run-0", text: "Old answer." }),
      message({ text: "## Done\n\nI added `clamp` next to **sum**." }),
      message({ text: "Checking the tests", phase: "commentary" }),
      message({ text: "Still typ", streaming: true }),
      { item: { type: "user_message", runId: "run-2" } as unknown as OrchestrationV2TurnItem },
    ];
    expect(latestReplyFrom(rows)).toEqual({
      runId: "run-1",
      text: "Done. I added clamp next to sum.",
    });
    expect(latestReplyFrom([message({ text: "   " })])).toBeNull();
  });
});
