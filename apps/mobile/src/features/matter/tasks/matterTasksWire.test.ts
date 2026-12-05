import { describe, expect, it } from "vite-plus/test";

import {
  decodeTaskList,
  decodeTaskReply,
  isMatterTasksApiError,
  isMatterTasksUnreachable,
  MatterTasksUnreachable,
  notJsonTasksReply,
  taskErrorCode,
  tasksApiError,
} from "./matterTasksWire";

const wireTask = {
  id: "task-1",
  title: "Write the release notes",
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
};

describe("matter tasks API", () => {
  it("decodes list and single-task replies and rejects bodies off the contract", () => {
    expect(decodeTaskList({ tasks: [wireTask] }).map((task) => task.id)).toEqual(["task-1"]);
    expect(decodeTaskReply({ task: wireTask }).title).toBe("Write the release notes");
    expect(() => decodeTaskList({ tasks: [{ ...wireTask, status: "someday" }] })).toThrow();
    expect(() => decodeTaskReply(null)).toThrow();
  });

  it("reads the server's error code and tells a missing route from a failure", () => {
    expect(taskErrorCode({ error: "task_not_found" })).toBe("task_not_found");
    expect(taskErrorCode({ error: 4 })).toBeNull();
    expect(taskErrorCode("Not Found")).toBeNull();

    const missing = tasksApiError(404, null);
    expect(isMatterTasksApiError(missing)).toBe(true);
    expect(missing.routeMissing).toBe(true);
    expect(missing.message).toBe("Tasks request failed (404).");
    expect(tasksApiError(405, null).routeMissing).toBe(true);
    const conflict = tasksApiError(409, "task_conflict");
    expect(conflict.routeMissing).toBe(false);
    expect(conflict.message).toBe("task_conflict");
    // An older server answers unknown GETs with its web app's HTML.
    expect(notJsonTasksReply(200).routeMissing).toBe(true);
    expect(isMatterTasksUnreachable(new MatterTasksUnreachable({}))).toBe(true);
  });
});
