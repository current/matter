import { ProjectId, ProviderInstanceId, RunId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture, type ThreadFixtureOverrides } from "../../../test-fixtures";
import { filterThreadsByQuery, toMatterThreadItem } from "./matterSidebar.logic";

const NOW_ISO = "2026-03-10T15:00:00.000Z";
const MATTER = { key: "env:matter", name: "Matter" };
const LILT = { key: "env:lilt", name: "Lilt" };

function item(
  id: string,
  overrides: ThreadFixtureOverrides = {},
  project: { key: string; name: string } | null = MATTER,
) {
  return toMatterThreadItem(
    makeThreadFixture({
      id: ThreadId.make(id),
      projectId: ProjectId.make(project?.key ?? "none"),
      title: id,
      latestUserMessageAt: "2026-03-10T14:00:00.000Z",
      ...overrides,
    }),
    project,
    NOW_ISO,
  );
}

const runtime = (status: "running" | "completed") => ({
  status,
  activeRunId: status === "running" ? RunId.make("run") : null,
  activityStartedAt: status === "running" ? "2026-03-10T14:56:00.000Z" : null,
  providerInstanceId: ProviderInstanceId.make("codex"),
  providerName: "Codex",
  lastError: null,
  updatedAt: NOW_ISO,
});

const completed = (completedAt: string) => ({
  latestRun: completedRun(completedAt),
  runtime: runtime("completed"),
});

const completedRun = (completedAt: string) => ({
  runId: RunId.make("run-done"),
  status: "completed" as const,
  requestedAt: null,
  startedAt: "2026-03-10T13:00:00.000Z",
  completedAt,
  assistantMessageId: null,
});

describe("toMatterThreadItem", () => {
  it("puts pending approvals and questions in front of everything", () => {
    expect(item("a", { hasPendingApprovals: true })).toMatchObject({
      attention: "needs",
      needsKind: "approval",
    });
    expect(item("q", { hasPendingUserInput: true })).toMatchObject({
      attention: "needs",
      needsKind: "input",
    });
  });

  it("marks running threads with when the run started", () => {
    expect(item("r", { runtime: runtime("running") })).toMatchObject({
      attention: "running",
      runningSince: "2026-03-10T14:56:00.000Z",
      providerName: "Codex",
    });
  });

  it("treats an unseen completion as ready to review and a seen one as idle", () => {
    const done = completed("2026-03-10T14:30:00.000Z");
    expect(item("unseen", { ...done, lastVisitedAt: "2026-03-10T14:00:00.000Z" })).toMatchObject({
      attention: "review",
      unread: true,
    });
    expect(item("seen", { ...done, lastVisitedAt: "2026-03-10T14:45:00.000Z" })).toMatchObject({
      attention: "idle",
      unread: false,
    });
  });

  it("keeps a thread parked on background work out of Running", () => {
    expect(item("parked", { runtime: { ...runtime("completed"), status: "idle" } }).attention).toBe(
      "idle",
    );
  });

  it("counts work the agent resumes from as running, but not a dev server left behind", () => {
    const parked = { runtime: { ...runtime("completed"), status: "idle" as const } };
    const awaited = item("awaited", {
      ...parked,
      pendingBackgroundTasks: [{ taskId: "replay", kind: "command", awaited: true }],
    });
    expect(awaited).toMatchObject({ attention: "running", waitsOnBackground: true });
    expect(
      item("task", {
        ...parked,
        pendingBackgroundTasks: [{ taskId: "task", kind: "background_task" }],
      }),
    ).toMatchObject({ attention: "running", waitsOnBackground: true });
    expect(
      item("server", {
        ...parked,
        pendingBackgroundTasks: [{ taskId: "dev", kind: "command" }],
      }),
    ).toMatchObject({ attention: "idle", waitsOnBackground: false });
    expect(item("r", { runtime: runtime("running") }).waitsOnBackground).toBe(false);
  });
});

describe("filterThreadsByQuery", () => {
  it("matches every term against the title and project name", () => {
    const items = [item("Island spring morphs"), item("Onboarding copy", {}, LILT)];
    expect(filterThreadsByQuery(items, "spring Matter").map((entry) => entry.title)).toEqual([
      "Island spring morphs",
    ]);
    expect(filterThreadsByQuery(items, "lilt").map((entry) => entry.title)).toEqual([
      "Onboarding copy",
    ]);
    expect(filterThreadsByQuery(items, "  ")).toBe(items);
  });
});
