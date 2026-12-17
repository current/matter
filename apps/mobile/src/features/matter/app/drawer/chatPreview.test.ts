import type { MatterTimelineRowState } from "@t3tools/client-runtime/matter/timeline-feed";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { mSource as m } from "gt-react-native";
import {
  chatPreview,
  chatRowTime,
  errorFirstLine,
  latestReplyFrom,
  shellRunningSubagentCount,
  type ChatPreviewShell,
} from "./chatPreview";
import { chatPreviewText } from "./chatPreviewText";

function shell(overrides: Partial<Record<keyof ChatPreviewShell, unknown>> = {}): ChatPreviewShell {
  return {
    latestRun: { runId: "run-1", status: "completed" },
    runtime: null,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    blockedOnThreadWait: false,
    ...overrides,
  } as unknown as ChatPreviewShell;
}

const idle: MatterTimelineRowState = { tone: "idle", age: "1h" };
const running: MatterTimelineRowState = { tone: "running", elapsed: "2m" };
const item = { providerName: "Claude" };
const preview = (
  state: MatterTimelineRowState,
  thread: ChatPreviewShell | undefined = shell(),
  reply: { runId: string; text: string } | null = null,
  workingSubagents?: number,
) => chatPreview({ state, item, shell: thread, reply, workingSubagents });

describe("chatPreview", () => {
  it("says what a chat waits on from you", () => {
    expect(preview({ tone: "needs", kind: "approval", age: "1m" }).kind).toBe("approval");
    expect(preview({ tone: "needs", kind: "input", age: "1m" }).kind).toBe("question");
    expect(preview({ tone: "needs", kind: "request", age: "1m" }).kind).toBe("guest");
    expect(preview({ tone: "needs", kind: "subagent", age: "1m" }).kind).toBe("subagent");
    expect(preview({ tone: "needs", kind: "limited", age: "1m" }).kind).toBe("limited");
  });

  it("names what a running chat is doing as far as its shell tells", () => {
    expect(preview(running)).toEqual({ kind: "responding", provider: "Claude" });
    expect(preview(running, shell({ runtime: { status: "queued" } })).kind).toBe("queued");
    expect(preview(running, shell({ runtime: { status: "starting" } })).kind).toBe("starting");
    expect(
      preview(running, shell({ latestRun: { runId: "r", status: "running", turnEnded: true } }))
        .kind,
    ).toBe("finishing");
    const tasks = [
      { taskId: "a", kind: "subagent" },
      { taskId: "b", kind: "subagent" },
    ];
    expect(
      preview({ tone: "background", elapsed: "1m" }, shell({ pendingBackgroundTasks: tasks })),
    ).toEqual({ kind: "waiting", subagents: 2, commands: 0, other: 0 });
    expect(
      preview(running, shell({ runtime: { status: "running" }, blockedOnThreadWait: true })).kind,
    ).toBe("waiting");
  });

  it("keeps live working subagent counts during parent responses and mixed background work", () => {
    const respondingWithSubagents = preview(
      running,
      shell({
        runtime: { status: "running" },
        pendingBackgroundTasks: [],
        runningSubagentCount: 2,
      }),
    );
    expect(respondingWithSubagents).toEqual({
      kind: "responding",
      provider: "Claude",
      subagents: 2,
    });
    expect(chatPreviewText(respondingWithSubagents, m)).toBe("Claude is responding… · 2 subagents");

    const startingWithSubagent = preview(
      running,
      shell({ runtime: { status: "starting" }, runningSubagentCount: 1 }),
    );
    expect(chatPreviewText(startingWithSubagent, m)).toBe("Starting… · 1 subagent");

    const finishingWithSubagents = preview(
      running,
      shell({ latestRun: { runId: "r", status: "running", turnEnded: true } }),
      null,
      3,
    );
    expect(chatPreviewText(finishingWithSubagents, m)).toBe("Wrapping up… · 3 subagents");

    const blockedDuringParentRun = preview(
      running,
      shell({
        runtime: { status: "running" },
        blockedOnThreadWait: true,
        pendingBackgroundTasks: [],
        runningSubagentCount: 2,
      }),
    );
    expect(blockedDuringParentRun).toEqual({
      kind: "waiting",
      subagents: 2,
      commands: 0,
      other: 0,
    });
    expect(chatPreviewText(blockedDuringParentRun, m)).toBe("Waiting on 2 subagents");

    const mixedWork = preview(
      { tone: "background", elapsed: "1m" },
      shell({
        runningSubagentCount: 2,
        pendingBackgroundTasks: [
          { taskId: "s1", kind: "subagent" },
          { taskId: "s2", kind: "subagent" },
          { taskId: "c1", kind: "command", awaited: true },
        ],
      }),
    );
    expect(mixedWork).toEqual({ kind: "waiting", subagents: 2, commands: 1, other: 0 });
    expect(chatPreviewText(mixedWork, m)).toBe("Waiting on 2 subagents and 1 command");

    const mixedThreeWays = preview(
      { tone: "background", elapsed: "1m" },
      shell({
        pendingBackgroundTasks: [
          { taskId: "s1", kind: "subagent" },
          { taskId: "c1", kind: "command", awaited: true },
          { taskId: "m1", kind: "monitor", awaited: true },
        ],
      }),
    );
    expect(chatPreviewText(mixedThreeWays, m)).toBe(
      "Waiting on 1 subagent, 1 command and 1 background task",
    );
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

  it("keeps a failure's first line, seen or not, and a usage limit as the limit", () => {
    const failed = shell({
      latestRun: { runId: "run-1", status: "failed" },
      runtime: { status: "failed", lastError: "\n  Provider exited (code 1)\nstack…" },
    });
    expect(preview({ tone: "failed", age: "1m" }, failed)).toEqual({
      kind: "failed",
      error: "Provider exited (code 1)",
    });
    expect(preview(idle, failed).kind).toBe("failed");
    const limited = shell({
      latestRun: { runId: "run-1", status: "failed" },
      runtime: { status: "failed", lastErrorClass: "usage_limit", lastError: "limit" },
    });
    expect(preview(idle, limited).kind).toBe("limited");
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

describe("chatRowTime", () => {
  const now = new Date(2026, 5, 10, 15, 0).getTime();
  const at = (...parts: [number, number, number]) =>
    new Date(2026, parts[0], parts[1], parts[2]).toISOString();

  it("dates today by the clock, then Yesterday, the weekday and the date", () => {
    expect(chatRowTime(at(5, 10, 1), now)?.kind).toBe("time");
    expect(chatRowTime(at(5, 9, 23), now)?.kind).toBe("yesterday");
    expect(chatRowTime(at(5, 4, 12), now)?.kind).toBe("weekday");
    expect(chatRowTime(at(5, 3, 12), now)?.kind).toBe("date");
    expect(chatRowTime("not a date", now)).toBeNull();
  });
});

describe("errorFirstLine", () => {
  it("caps a long line", () => {
    expect(errorFirstLine("x".repeat(300))?.length).toBe(140);
    expect(errorFirstLine(null)).toBeNull();
  });
});
