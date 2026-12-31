// oxlint-disable effecttsgo/global-date -- Due dates are local calendar days.
import { EnvironmentId, ThreadId, type RunId } from "@t3tools/contracts/baseSchemas";
import type { MatterTask } from "@t3tools/contracts/matterTasks";
import { describe, expect, it } from "vite-plus/test";

import {
  awaitingTaskIds,
  completedTasks,
  describeTaskDueDate,
  groupTasksByStatus,
  isTaskOverdue,
  listViewTasks,
  planTaskMove,
  splitAwaitingTasks,
  startedTaskStatus,
  taskThreadState,
  type MatterTaskThreadShell,
} from "./tasks.ts";
import type { MatterRowStatusInput } from "./timelineFeed.ts";

const task = (overrides: Partial<MatterTask> & Pick<MatterTask, "id">): MatterTask => ({
  title: overrides.id,
  note: "",
  status: "todo",
  order: 0,
  projectId: null,
  dueDate: null,
  priority: "none",
  providerInstanceId: null,
  model: null,
  effort: null,
  workspaceMode: "local",
  interactionMode: "default",
  linkedThreadRef: null,
  createdByThreadRef: null,
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-01T00:00:00.000Z",
  completedAt: null,
  ...overrides,
});

type Shell = MatterTaskThreadShell & { readonly status: MatterRowStatusInput };
const statusOf = (shell: Shell) => shell.status;
const runId = "run-1" as RunId;

function shell(
  status: MatterRowStatusInput,
  overrides: Partial<Omit<Shell, "status">> & { readonly runStatus?: "completed" | "running" } = {},
): Shell {
  const runStatus = overrides.runStatus ?? (status === "working" ? "running" : "completed");
  return {
    environmentId: EnvironmentId.make("env-1"),
    id: ThreadId.make("thread-1"),
    status,
    runtime: null,
    interactionMode: "default",
    hasActionableProposedPlan: false,
    latestRun: {
      runId,
      status: runStatus,
      assistantMessageId: null,
      requestedAt: "2026-11-01T10:00:00.000Z",
      startedAt: "2026-11-01T10:00:00.000Z",
      completedAt: runStatus === "running" ? null : "2026-11-01T10:05:00.000Z",
    },
    ...overrides,
  };
}

describe("task order", () => {
  it("groups by status in board order and lists finished tasks newest first", () => {
    const tasks = [
      task({ id: "b", order: 1 }),
      task({ id: "a", order: 0 }),
      task({ id: "p", status: "in_progress" }),
      task({ id: "old", status: "done", completedAt: "2026-11-02T00:00:00.000Z" }),
      task({ id: "new", status: "done", completedAt: "2026-11-03T00:00:00.000Z" }),
    ];
    const groups = groupTasksByStatus(tasks);
    expect(groups.todo.map((entry) => entry.id)).toEqual(["a", "b"]);
    expect(groups.in_progress.map((entry) => entry.id)).toEqual(["p"]);
    expect(completedTasks(tasks).map((entry) => entry.id)).toEqual(["new", "old"]);
    const list = listViewTasks(tasks, false);
    expect(list.open.map((entry) => entry.id)).toEqual(["a", "b", "p"]);
    expect(list.completed).toEqual([]);
    expect(list.completedCount).toBe(2);
  });

  it("places a moved task between its neighbours and skips moves that change nothing", () => {
    const tasks = [task({ id: "a", order: 0 }), task({ id: "b", order: 1 })];
    expect(planTaskMove(tasks, "b", "todo", "a")).toEqual({ id: "b", status: "todo", order: -1 });
    expect(planTaskMove(tasks, "a", "todo", "b")).toBeNull();
  });

  it("moves open work into In progress when an agent starts on it", () => {
    expect(startedTaskStatus("todo")).toBe("in_progress");
    expect(startedTaskStatus("done")).toBe("in_progress");
    expect(startedTaskStatus("in_review")).toBe("in_review");
  });
});

describe("linked thread state", () => {
  it("reads the thread through the client's own row status", () => {
    expect(taskThreadState(null, statusOf)).toBe("idle");
    for (const status of ["approval", "input", "request", "limited"] as const) {
      expect(taskThreadState(shell(status), statusOf)).toBe("needs");
    }
    expect(taskThreadState(shell("working"), statusOf)).toBe("running");
    expect(taskThreadState(shell("preparing"), statusOf)).toBe("running");
    expect(taskThreadState(shell("failed"), statusOf)).toBe("failed");
    expect(taskThreadState(shell("blocked"), statusOf)).toBe("blocked");
    expect(taskThreadState(shell("ready"), statusOf)).toBe("done");
    expect(taskThreadState(shell("offline"), statusOf)).toBe("idle");
  });

  it("counts a turn waiting on a child as running, and a settled plan as Plan ready", () => {
    const runtime = {
      status: "running" as const,
      activeRunId: runId,
      providerInstanceId: "codex" as never,
      providerName: "Codex",
      lastError: null,
      updatedAt: "2026-11-01T10:05:00.000Z",
    };
    expect(taskThreadState(shell("waiting", { runtime }), statusOf)).toBe("running");
    const plan = { interactionMode: "plan" as const, hasActionableProposedPlan: true };
    expect(taskThreadState(shell("ready", plan), statusOf)).toBe("plan");
    expect(
      taskThreadState(shell("ready", { ...plan, runtime, runStatus: "running" }), statusOf),
    ).toBe("idle");
  });

  it("holds open linked tasks whose thread needs the user, matched by environment", () => {
    const ref = { environmentId: "env-1", threadId: "thread-1" };
    const tasks = [
      task({ id: "linked", linkedThreadRef: ref }),
      task({ id: "unlinked" }),
      task({ id: "done", status: "done", linkedThreadRef: ref }),
    ];
    expect([...awaitingTaskIds(tasks, [shell("approval")], statusOf)]).toEqual(["linked"]);
    expect(awaitingTaskIds(tasks, [shell("working")], statusOf).size).toBe(0);
    const elsewhere = { ...shell("approval"), environmentId: EnvironmentId.make("env-2") };
    expect(awaitingTaskIds(tasks, [elsewhere], statusOf).size).toBe(0);
    const { awaiting, rest } = splitAwaitingTasks(tasks, new Set(["linked"]));
    expect(awaiting.map((entry) => entry.id)).toEqual(["linked"]);
    expect(rest.map((entry) => entry.id)).toEqual(["unlinked", "done"]);
  });
});

describe("due dates", () => {
  const today = new Date(2026, 10, 26, 15);
  it("names nearby days and flags open tasks past due", () => {
    expect(describeTaskDueDate("2026-11-25", today).relativeDays).toBe(-1);
    expect(describeTaskDueDate("2026-11-27", today).relativeDays).toBe(1);
    expect(describeTaskDueDate("not a date", today)).toEqual({
      relativeDays: null,
      label: "not a date",
    });
    expect(isTaskOverdue({ dueDate: "2026-11-25", status: "todo" }, today)).toBe(true);
    expect(isTaskOverdue({ dueDate: "2026-11-25", status: "done" }, today)).toBe(false);
  });
});
