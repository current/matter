import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { MatterTask } from "@t3tools/contracts/matterTasks";
import { describe, expect, it } from "vite-plus/test";

import { mSource as m } from "gt-react-native";
import { makeThreadShellFixture } from "../../../test-fixtures";
import { MatterTasksUnreachable, tasksApiError } from "./matterTasksWire";
import {
  awaitingTaskKeys,
  buildMatterTaskSections,
  describeMatterTaskError,
  describeMatterTasksLoadError,
  indexThreadsForTasks,
  linkedTaskThread,
  matterTaskDueLabel,
  matterTaskEntryKey,
  matterTaskPriorityMark,
  matterTaskRowDetail,
  matterTaskSectionTitle,
  type MatterTaskEntry,
} from "./matterTasksList";

const homeId = EnvironmentId.make("env-home");
const workId = EnvironmentId.make("env-work");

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

const entry = (environmentId: EnvironmentId, value: MatterTask): MatterTaskEntry => ({
  key: matterTaskEntryKey(environmentId, value.id),
  environmentId,
  task: value,
});

const linkTo = (environmentId: EnvironmentId, threadId: string) => ({
  environmentId: String(environmentId),
  threadId,
});

describe("buildMatterTaskSections", () => {
  it("leads with Awaiting you, then the board's columns, finished tasks last", () => {
    const entries = [
      entry(homeId, task({ id: "b", order: 1 })),
      entry(homeId, task({ id: "a", order: 0 })),
      entry(workId, task({ id: "waiting", status: "in_progress" })),
      entry(homeId, task({ id: "review", status: "in_review" })),
      entry(homeId, task({ id: "old", status: "done", completedAt: "2026-11-02T00:00:00.000Z" })),
      entry(homeId, task({ id: "new", status: "done", completedAt: "2026-11-03T00:00:00.000Z" })),
    ];
    const sections = buildMatterTaskSections(
      entries,
      new Set([matterTaskEntryKey(workId, "waiting")]),
    );
    expect(sections.map((section) => section.id)).toEqual([
      "awaiting",
      "todo",
      "in_review",
      "done",
    ]);
    expect(sections.map((section) => section.entries.map((item) => item.task.id))).toEqual([
      ["waiting"],
      ["a", "b"],
      ["review"],
      ["new", "old"],
    ]);
  });

  it("keeps tasks with the same id on different servers apart", () => {
    const entries = [entry(homeId, task({ id: "same" })), entry(workId, task({ id: "same" }))];
    const sections = buildMatterTaskSections(
      entries,
      new Set([matterTaskEntryKey(workId, "same")]),
    );
    expect(sections.map((section) => section.entries.map((item) => item.environmentId))).toEqual([
      [workId],
      [homeId],
    ]);
  });
});

describe("linked threads", () => {
  const asking = makeThreadShellFixture({
    environmentId: workId,
    id: ThreadId.make("thread-asking"),
    title: "Asking",
    hasPendingUserInput: true,
  });

  it("finds tasks whose thread waits on the user, on the thread's own server", () => {
    const entries = [
      entry(workId, task({ id: "t1", linkedThreadRef: linkTo(workId, "thread-asking") })),
      entry(homeId, task({ id: "t2", linkedThreadRef: linkTo(homeId, "thread-asking") })),
      entry(
        workId,
        task({ id: "t3", status: "done", linkedThreadRef: linkTo(workId, "thread-asking") }),
      ),
    ];
    expect([...awaitingTaskKeys(entries, [asking])]).toEqual([matterTaskEntryKey(workId, "t1")]);
  });

  it("names what the linked thread is waiting for", () => {
    const linked = linkedTaskThread(
      task({ id: "t1", linkedThreadRef: linkTo(workId, "thread-asking") }),
      indexThreadsForTasks([asking]),
      m,
    );
    expect(linked?.state).toBe("needs");
    expect(linked?.label).toBe("Question");
    expect(linkedTaskThread(task({ id: "t2" }), indexThreadsForTasks([asking]), m)).toBeNull();
  });
});

describe("row text", () => {
  const today = new Date(2026, 10, 10);

  it("says relative days and flags overdue open tasks", () => {
    expect(matterTaskDueLabel(task({ id: "a", dueDate: "2026-11-10" }), today, m)).toEqual({
      label: "Today",
      overdue: false,
    });
    expect(matterTaskDueLabel(task({ id: "b", dueDate: "2026-11-11" }), today, m)?.label).toBe(
      "Tomorrow",
    );
    expect(matterTaskDueLabel(task({ id: "c", dueDate: "2026-11-09" }), today, m)).toEqual({
      label: "Yesterday",
      overdue: true,
    });
    expect(
      matterTaskDueLabel(task({ id: "d", dueDate: "2026-11-01", status: "done" }), today, m)
        ?.overdue,
    ).toBe(false);
    expect(matterTaskDueLabel(task({ id: "e" }), today, m)).toBeNull();
  });

  it("joins only the parts a row has, in order", () => {
    expect(
      matterTaskRowDetail({
        due: { label: "Yesterday", overdue: true },
        projectTitle: "matter",
        linked: null,
        environmentLabel: "Studio",
      }),
    ).toEqual([
      { kind: "due", text: "Yesterday", tone: "overdue" },
      { kind: "project", text: "matter", tone: null },
      { kind: "server", text: "Studio", tone: null },
    ]);
    expect(
      matterTaskRowDetail({ due: null, projectTitle: null, linked: null, environmentLabel: null }),
    ).toEqual([]);
  });

  it("marks priority like Reminders and titles sections", () => {
    expect(
      ["none", "low", "medium", "high"].map((p) => matterTaskPriorityMark(p as never)),
    ).toEqual([null, "!", "!!", "!!!"]);
    expect(matterTaskSectionTitle("awaiting", m)).toBe("Awaiting you");
    expect(matterTaskSectionTitle("in_review", m)).toBe("In review");
  });
});

describe("describeMatterTaskError", () => {
  it("says what went wrong without the server's raw codes", () => {
    expect(describeMatterTaskError(new MatterTasksUnreachable({}), m)).toBe(
      "Couldn't reach the server. Check its connection and try again.",
    );
    expect(describeMatterTaskError(tasksApiError(404, "not_found"), m)).toBe(
      "This task no longer exists.",
    );
    expect(describeMatterTaskError(tasksApiError(500, "write_failed"), m)).toBe(
      "The server couldn't save the change (500).",
    );
  });

  it("speaks of loading, never of a change, when a list didn't load", () => {
    for (const status of [401, 403, 404, 500])
      expect(describeMatterTasksLoadError(tasksApiError(status, "failed"), m)).toMatch(
        /allowed to see the tasks|couldn't load its tasks/,
      );
  });
});
