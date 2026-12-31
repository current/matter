import { ProjectId, ScheduledTaskId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import { expect, it } from "vite-plus/test";
import { routineBindingChanged, savedInputs } from "./ScheduledTaskRoutine.ts";

it("blocks stale routine edits across pin, invalidation and clear, including a clear between reads", () => {
  const task: ScheduledTask = {
    id: ScheduledTaskId.make("timer"),
    title: "Report",
    prompt: "Summarize",
    sendMode: "queue",
    botId: "reporter",
    threadId: ThreadId.make("main"),
    projectId: ProjectId.make("project"),
    schedule: { type: "interval", everyMs: 3600000 },
    enabled: true,
    modelSelection: { instanceId: ProviderInstanceId.make("work"), model: "custom" },
    workspaceStrategy: { type: "root" },
    runtimeMode: "approval-required",
    interactionMode: "plan",
    createdBy: "user",
    creationSource: "web",
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    nextRunAt: null,
    lastRunAt: null,
    lastRunStatus: "never",
    lastRunError: null,
    runCount: 0,
  };
  const pinned = {
    ...task,
    matterInputs: {
      revision: 1,
      files: [{ artifactId: "00be5e5e-5cd1-441a-b13d-452655440001", version: 3 }],
    },
  };
  const invalid = { ...task, matterInputs: { revision: 1, files: [], invalid: true } };
  const cleared = { ...task, matterInputs: { revision: 2, files: [] } };
  expect(savedInputs(task)).toBeNull();
  expect(savedInputs(cleared)).toBeNull();
  expect(savedInputs(pinned)).toEqual(pinned.matterInputs);
  expect(savedInputs(invalid)).toEqual(invalid.matterInputs);
  expect(routineBindingChanged(task, pinned)).toBe(true);
  expect(routineBindingChanged(pinned, invalid)).toBe(true);
  expect(routineBindingChanged(invalid, cleared)).toBe(true);
  expect(routineBindingChanged(task, cleared)).toBe(true);
  expect(routineBindingChanged(cleared, { ...cleared, runCount: 1 })).toBe(false);
});
