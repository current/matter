import {
  EnvironmentId,
  MessageId,
  PlanId,
  ProjectId,
  ThreadId,
  type OrchestrationV2AppThreadLineage,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { makeStreamingTimelineFixture } from "../test-fixtures";
import { currentBotCommand, islandBotKey, islandBotState } from "./islandBots";
import {
  deriveIslandThreadActivity,
  describeToolItem,
  isIslandMainThread,
  islandShellState,
  orderIslandThreads,
} from "./islandThreadActivity";

const { base, runId, historyRunId } = makeStreamingTimelineFixture();

function projection(items: ReadonlyArray<OrchestrationV2TurnItem>, runs = [{ id: runId }]) {
  return { runs, visibleTurnItems: items.map((item) => ({ item })) };
}

const todoList = (id: string, run: typeof runId): OrchestrationV2TurnItem => ({
  ...base(id, run, 1),
  type: "todo_list",
  planId: PlanId.make("plan"),
  steps: [
    { id: "a", text: "Springs", status: "completed" },
    { id: "b", text: "Carousel", status: "running" },
    { id: "c", text: "Tests", status: "pending" },
  ],
});

describe("isIslandMainThread", () => {
  const parent = ThreadId.make("parent");
  const lineage = (
    overrides: Partial<OrchestrationV2AppThreadLineage>,
  ): OrchestrationV2AppThreadLineage => ({
    parentThreadId: null,
    relationshipToParent: null,
    rootThreadId: parent,
    ...overrides,
  });

  it.each([
    ["a top-level thread", { lineage: lineage({}) }, true],
    [
      "a fork",
      { lineage: lineage({ parentThreadId: parent, relationshipToParent: "fork" }) },
      true,
    ],
    [
      "a subagent",
      { lineage: lineage({ parentThreadId: parent, relationshipToParent: "subagent" }) },
      false,
    ],
    ["a side chat", { lineage: lineage({ parentThreadId: parent, sideChat: true }) }, false],
    [
      "a workflow step",
      { lineage: lineage({ parentThreadId: parent, workflowStep: true }) },
      false,
    ],
    ["a child without a relationship", { lineage: lineage({ parentThreadId: parent }) }, false],
    [
      "a delegated task",
      {
        lineage: lineage({}),
        delegatedFrom: { environmentId: EnvironmentId.make("env"), threadId: parent },
      },
      false,
    ],
    ["an archived thread", { lineage: lineage({}), archivedAt: "2026-01-01T00:00:00Z" }, false],
  ] as const)("%s → %s", (_name, thread, expected) => {
    expect(isIslandMainThread({ archivedAt: null, ...thread })).toBe(expected);
  });
});

describe("islandShellState", () => {
  it.each([
    ["approval", undefined, "needs-you"],
    ["request", undefined, "needs-you"],
    ["preparing", "preparing", "running"],
    ["waiting", "running", "running"],
    ["ready", "completed", "done"],
    ["ready", "failed", "failed"],
    ["limited", "failed", "limited"],
    ["ready", "interrupted", "idle"],
  ] as const)("%s with a %s run → %s", (sidebarStatus, runStatus, expected) => {
    expect(islandShellState(sidebarStatus, runStatus)).toBe(expected);
  });
});

describe("orderIslandThreads", () => {
  it("puts needs-you first, then running, then finished, newest first and capped", () => {
    const ordered = orderIslandThreads(
      [
        { id: "done-old", status: "done", sortAt: 5 },
        { id: "run-old", status: "running", sortAt: 1 },
        { id: "ask", status: "needs-you", sortAt: 0 },
        { id: "failed-new", status: "failed", sortAt: 9 },
        { id: "run-new", status: "running", sortAt: 3 },
      ] as const,
      4,
    );
    expect(ordered.map((entry) => entry.id)).toEqual(["ask", "run-new", "run-old", "failed-new"]);
  });
});

describe("describeToolItem", () => {
  it("prefers the provider title, else the first command line or a file basename", () => {
    expect(
      describeToolItem({
        ...base("read", runId, 1),
        type: "dynamic_tool",
        toolName: "read_file",
        title: "Read ship-local.mjs",
        input: {},
      }),
    ).toBe("Read ship-local.mjs");
    expect(
      describeToolItem({
        ...base("cmd", runId, 2),
        type: "command_execution",
        input: "vp test run\n--watch",
      }),
    ).toBe("vp test run");
    expect(
      describeToolItem({ ...base("edit", runId, 3), type: "file_change", fileName: "/repo/a.ts" }),
    ).toBe("a.ts");
    expect(
      describeToolItem({
        ...base("think", runId, 4),
        type: "reasoning",
        text: "",
        streaming: false,
      }),
    ).toBeNull();
  });
});

describe("deriveIslandThreadActivity", () => {
  const idle = { awaitingUser: false, preparingWorktree: false };

  it("reads the running tool's phase and label, and the newest plan from any run", () => {
    expect(
      deriveIslandThreadActivity(
        projection([
          todoList("plan", historyRunId),
          { ...base("edit", runId, 2), type: "file_change", fileName: "/repo/done.ts" },
          {
            ...base("cmd", runId, 3),
            type: "command_execution",
            status: "running",
            input: "vp test run",
          },
        ]),
        idle,
      ),
    ).toEqual({
      phase: "running",
      detail: "vp test run",
      plan: { completed: 1, total: 3, currentStep: "Carousel" },
    });
  });

  it("falls back to the plan step while thinking or writing", () => {
    expect(
      deriveIslandThreadActivity(
        projection([
          todoList("plan", runId),
          {
            ...base("reply", runId, 2),
            type: "assistant_message",
            messageId: MessageId.make("reply"),
            text: "Almost",
            streaming: true,
            status: "running",
          },
        ]),
        idle,
      ),
    ).toMatchObject({ phase: "writing", detail: "Carousel" });
    expect(
      deriveIslandThreadActivity(
        projection([{ ...base("think", runId, 2), type: "reasoning", text: "", streaming: true }]),
        idle,
      ),
    ).toEqual({ phase: "thinking", detail: null, plan: null });
  });

  it("ignores work still marked running in an older run", () => {
    expect(
      deriveIslandThreadActivity(
        projection([
          {
            ...base("stale", historyRunId, 1),
            type: "command_execution",
            status: "running",
            input: "stale",
          },
        ]),
        idle,
      ).phase,
    ).toBe("thinking");
  });

  it("puts waiting on the user and worktree setup ahead of the work", () => {
    const running = projection([
      { ...base("cmd", runId, 1), type: "command_execution", status: "running", input: "ls" },
    ]);
    expect(
      deriveIslandThreadActivity(running, { awaitingUser: true, preparingWorktree: false }).phase,
    ).toBe("input");
    expect(
      deriveIslandThreadActivity(null, { awaitingUser: false, preparingWorktree: true }).phase,
    ).toBe("setup");
  });
});

describe("Island bot commands", () => {
  const environmentId = EnvironmentId.make("remote");
  const id = ThreadId.make("main-chat");
  const projectId = ProjectId.make("original");
  const bot = {
    providerId: "matter",
    accountScopeId: environmentId,
    remoteBotId: "scout",
    defaultConversationId: id,
  };
  const fresh = {
    id: bot.remoteBotId,
    projectId,
    enabled: true,
    archivedAt: null,
    mainThreadId: id,
    activity: "idle" as const,
  };
  const shell = {
    environmentId,
    id,
    projectId,
    archivedAt: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    runtime: null,
  };
  const key = islandBotKey(environmentId, bot);
  const requestId = "island-1";

  it("never retargets Stop when the run or the host changed", () => {
    const stop = { type: "stop-bot" as const, key, runId, requestId };
    const working = { ...fresh, activity: "working" as const };
    const active = { ...shell, runtime: { status: "running" as const, activeRunId: runId } };
    expect(currentBotCommand(stop, environmentId, bot, working, active)).toEqual({
      type: "stop",
      input: { threadId: id, runId },
    });
    expect(
      currentBotCommand({ ...stop, runId: historyRunId }, environmentId, bot, working, active),
    ).toBeNull();
    const other = EnvironmentId.make("primary");
    expect(
      currentBotCommand(stop, other, { ...bot, accountScopeId: other }, working, {
        ...active,
        environmentId: other,
      }),
    ).toBeNull();
    expect(islandBotState({ status: "working" }, active, true, true)).toBe("offline");
  });

  it("withholds a draft if a request appeared, the bot was disabled or the chat changed", () => {
    const reply = { type: "reply-bot" as const, key, requestId, text: "Follow up" };
    expect(currentBotCommand(reply, environmentId, bot, fresh, shell)).toEqual({
      type: "reply",
      text: reply.text,
    });
    expect(
      currentBotCommand(reply, environmentId, bot, fresh, { ...shell, hasPendingApprovals: true }),
    ).toBeNull();
    expect(
      currentBotCommand(reply, environmentId, bot, { ...fresh, activity: "needs-you" }, shell),
    ).toBeNull();
    expect(
      currentBotCommand(reply, environmentId, bot, { ...fresh, enabled: false }, shell),
    ).toBeNull();
    expect(
      currentBotCommand(
        reply,
        environmentId,
        bot,
        { ...fresh, mainThreadId: ThreadId.make("new") },
        shell,
      ),
    ).toBeNull();
    expect(
      currentBotCommand(reply, environmentId, bot, fresh, {
        ...shell,
        projectId: ProjectId.make("moved"),
      }),
    ).toBeNull();
    expect(currentBotCommand(reply, environmentId, bot, fresh, null)).toBeNull();
  });
});
