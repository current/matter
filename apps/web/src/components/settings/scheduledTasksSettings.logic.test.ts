import {
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  ScheduledTaskId,
  ThreadId,
  type ScheduledTask,
} from "@t3tools/contracts";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type {
  SidebarProjectGroupMember,
  SidebarProjectSnapshot,
} from "../../sidebarProjectGrouping";
import { resolveSettingsScope, type SettingsScopeSearch } from "./settingsScope";
import {
  matchesScheduledTaskScope,
  replacesRoutineTrigger,
  routineBindingChanged,
  routineScheduleMatchesTrigger,
  routineScheduleFromDraft,
  routineTriggerDraft,
  routineTriggerToSave,
  scheduledTaskBot,
  scheduleFromDraft,
  taskToDraft,
} from "./scheduledTasksSettings.logic";

const laptopId = EnvironmentId.make("laptop");
const serverId = EnvironmentId.make("server");
const environments = [
  { environmentId: laptopId, label: "Laptop" },
  { environmentId: serverId, label: "Server" },
];

function member(id: string, environmentId: EnvironmentId): SidebarProjectGroupMember {
  return {
    id: ProjectId.make(id),
    environmentId,
    title: "T3 Code",
    workspaceRoot: `/repos/${id}`,
    physicalProjectKey: `${environmentId}:/repos/${id}`,
    environmentLabel:
      environments.find((environment) => environment.environmentId === environmentId)?.label ??
      null,
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-09-07T00:00:00.000Z",
    updatedAt: "2026-09-07T00:00:00.000Z",
  };
}

const first = member("first", laptopId);
const second = member("second", laptopId);
const third = member("third", serverId);
const other = member("other", serverId);

function group(
  projectKey: string,
  members: readonly SidebarProjectGroupMember[],
): SidebarProjectSnapshot {
  return {
    ...members[0]!,
    projectKey,
    displayName: projectKey,
    memberProjects: members,
    memberProjectRefs: members.map((project) => ({
      environmentId: project.environmentId,
      projectId: project.id,
    })),
    groupedProjectCount: members.length,
    environmentPresence: "mixed",
    allRemoteMembersAreDesktopLocal: false,
    allRemoteMembersAreWsl: false,
    remoteEnvironmentLabels: [],
    pinned: false,
    archived: false,
  };
}

const sameIdElsewhere = member("first", serverId);
const groups = [group("t3code", [first, second, third]), group("other", [other, sameIdElsewhere])];
const tasks = [first, second, third, other, sameIdElsewhere].map((project, index) => ({
  id: `task-${index}`,
  environmentId: project.environmentId,
  projectId: project.id,
}));

describe("scheduled task settings scope", () => {
  it.each<{ search: SettingsScopeSearch; expected: string[] }>([
    { search: {}, expected: ["task-0", "task-1", "task-2", "task-3", "task-4"] },
    { search: { machine: laptopId }, expected: ["task-0", "task-1"] },
    { search: { project: "t3code" }, expected: ["task-0", "task-1", "task-2"] },
    { search: { project: "missing" }, expected: [] },
  ])("lists only matching tasks for $search", ({ search, expected }) => {
    const scope = resolveSettingsScope(search, groups, environments);
    expect(
      tasks
        .filter((task) => matchesScheduledTaskScope(scope, task.environmentId, task.projectId))
        .map((task) => task.id),
    ).toEqual(expected);
  });
});

const legacyTask: ScheduledTask = {
  id: ScheduledTaskId.make("legacy-task"),
  title: "Review issues",
  prompt: "Review open issues",
  enabled: true,
  schedule: { type: "interval", everyMs: 60_000 },
  projectId: ProjectId.make("project"),
  threadId: null,
  workspaceStrategy: { type: "worktree", baseRef: "release" },
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
  runtimeMode: "full-access",
  interactionMode: "default",
  createdBy: "user",
  creationSource: "web",
  createdAt: "2026-09-17T00:00:00.000Z",
  updatedAt: "2026-09-17T00:00:00.000Z",
  nextRunAt: null,
  lastRunAt: null,
  lastRunStatus: "never",
  lastRunError: null,
  runCount: 0,
};

describe("fixed-time scheduled tasks", () => {
  it("keeps a fixed run time and rejects a cleared one", () => {
    const draft = taskToDraft({
      ...legacyTask,
      schedule: { type: "fixed_time", timeOfDay: "14:30" },
    });
    expect(scheduleFromDraft(draft)).toEqual({ type: "fixed_time", timeOfDay: "14:30" });
    // A native time input reports "" when it is cleared or only partly filled.
    expect(scheduleFromDraft({ ...draft, timeOfDay: "" })).toBeNull();
  });
});

describe("one-time scheduled tasks", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("round-trips the run time through the local date-time input", () => {
    const runAt = "2026-11-03T17:00:42.000Z";
    const draft = taskToDraft({ ...legacyTask, schedule: { type: "once", runAt } });
    expect(draft.scheduleMode).toBe("once");
    expect(scheduleFromDraft(draft)).toEqual({ type: "once", runAt });
    const moved = scheduleFromDraft({ ...draft, runAt: "2026-11-04T09:30" });
    expect(moved).toEqual({ type: "once", runAt: new Date("2026-11-04T09:30").toISOString() });
    expect(scheduleFromDraft({ ...draft, runAt: "" })).toBeNull();
  });

  it("rejects a time skipped by daylight saving", () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    const draft = taskToDraft({
      ...legacyTask,
      schedule: { type: "once", runAt: "2027-03-14T18:00:00.000Z" },
    });
    expect(scheduleFromDraft({ ...draft, runAt: "2027-03-14T02:30" })).toBeNull();
  });

  it("keeps the saved offset when an edit stays in an hour that repeats", () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    // 01:30 PST, the second 01:30 on 2026-11-01.
    const draft = taskToDraft({
      ...legacyTask,
      schedule: { type: "once", runAt: "2026-11-01T09:30:00.000Z" },
    });
    expect(scheduleFromDraft({ ...draft, runAt: "2026-11-01T01:35" })).toEqual({
      type: "once",
      runAt: "2026-11-01T09:35:00.000Z",
    });
  });
});

describe("webhook scheduled tasks", () => {
  const signature = { header: "x-signature", encoding: "base64", prefix: "" } as const;
  const webhookTask: ScheduledTask = {
    ...legacyTask,
    schedule: { type: "webhook", signature },
    webhook: { path: "/api/hooks/legacy-task/token", url: null, hasSecret: true },
  };

  it("keeps a stored secret when the secret field is left blank", () => {
    const draft = taskToDraft(webhookTask);
    expect(draft.scheduleMode).toBe("webhook");
    expect(draft.signatureSecret).toBe("");
    expect(scheduleFromDraft(draft)).toEqual({
      type: "webhook",
      signature,
      maxDeliveryAgeMinutes: null,
      dedupe: {},
    });
    expect(scheduleFromDraft({ ...draft, signatureSecret: " new " })).toEqual({
      type: "webhook",
      signature: { ...signature, secret: "new" },
      maxDeliveryAgeMinutes: null,
      dedupe: {},
    });
  });

  it("sends filters only when the form changed them", () => {
    const filters = [
      { path: "headers.x-github-event", op: "equals", value: "pull_request" },
      { path: "body.action", op: "in", value: ["opened", "reopened"] },
    ] as const;
    const draft = taskToDraft({
      ...webhookTask,
      schedule: { type: "webhook", signature, filters },
    });
    expect(draft.filters.map((filter) => filter.op)).toEqual(["equals", "in"]);
    // A title-only save leaves the key out, so the server keeps whatever is stored now.
    expect(scheduleFromDraft({ ...draft, title: "Renamed" })).not.toHaveProperty("filters");
    expect(scheduleFromDraft({ ...draft, filters: draft.filters.slice(0, 1) })).toMatchObject({
      filters: filters.slice(0, 1),
    });
    // Removing every row is a change, so it clears the stored filters.
    expect(scheduleFromDraft({ ...draft, filters: [] })).toMatchObject({ filters: [] });
    expect(
      scheduleFromDraft({
        ...draft,
        filters: [{ id: "f1", path: "body.action", op: "in", value: " , " }],
      }),
    ).toBeNull();
  });
});

describe("global routine edits", () => {
  const bot = { id: "lead", threadId: ThreadId.make("main"), projectId: first.id };
  const routine = {
    ...legacyTask,
    botId: bot.id,
    threadId: bot.threadId,
    projectId: bot.projectId,
  };
  const event = {
    ...routine,
    schedule: { type: "webhook", signature: null },
    matterTrigger: {
      type: "event",
      events: ["thread.failed", "email.received"],
      projectId: second.id,
      fromContains: "billing",
      subjectContains: "invoice",
    },
  } as const;
  const watch = {
    ...routine,
    schedule: { type: "interval", everyMs: 900_000 },
    matterTrigger: {
      type: "watch",
      url: "https://example.test",
      extract: { kind: "json", path: "data.status" },
    },
  } as const;
  const gmail = {
    ...watch,
    matterTrigger: { type: "gmail", email: "work@example.test", query: "from:billing" },
  } as const;

  it("keeps the owner, watched target, filters and event project on a title edit", () => {
    const dormantMail = {
      ...event,
      matterTrigger: { ...event.matterTrigger, events: ["thread.failed"] },
    } as const;
    for (const task of [event, dormantMail, watch, gmail]) {
      expect(scheduledTaskBot(task)).toEqual(bot);
      const draft = { ...taskToDraft(task), title: "Renamed" };
      const matter = routineTriggerDraft(task);
      expect(routineScheduleMatchesTrigger(task)).toBe(true);
      expect(replacesRoutineTrigger(task, matter, draft.scheduleMode)).toBe(false);
      expect(replacesRoutineTrigger(task, routineTriggerDraft(null), "fixed")).toBe(true);
      const schedule = routineScheduleFromDraft(draft, matter, task);
      expect(schedule).toEqual(task.schedule);
      expect(routineTriggerToSave(task, matter, schedule!, bot.projectId)).toEqual(
        task.matterTrigger,
      );
    }
    expect(scheduledTaskBot(legacyTask)).toBeUndefined();
    expect(scheduledTaskBot({ ...watch, threadId: null })).toBeUndefined();
  });

  it("keeps signing and bearer secrets write-only and doesn't opt legacy hooks into payload forwarding", () => {
    const signature = { header: "x-signature", encoding: "hex", prefix: "" } as const;
    const plain = {
      ...routine,
      schedule: { type: "webhook", signature, filters: [{ path: "body.release", op: "exists" }] },
    } as const;
    const options = {
      type: "webhook",
      bearer: true,
      passPayload: false,
      replayProtection: true,
    } as const;
    const guarded = { ...plain, matterTrigger: { ...options, hasBearerSecret: true } };
    const draft = taskToDraft(guarded);
    const matter = routineTriggerDraft(guarded);
    const schedule = routineScheduleFromDraft(draft, matter, guarded)!;
    expect(schedule.type === "webhook" && schedule.signature).toEqual(signature);
    expect(schedule).not.toHaveProperty("filters");
    expect(routineScheduleMatchesTrigger({ ...event, schedule: plain.schedule })).toBe(false);
    expect(routineScheduleMatchesTrigger({ ...guarded, schedule: watch.schedule })).toBe(false);
    for (const task of [plain, guarded]) {
      expect(replacesRoutineTrigger(task, matter, "webhook")).toBe(false);
      expect(replacesRoutineTrigger(task, routineTriggerDraft(event), "webhook")).toBe(true);
      expect(replacesRoutineTrigger(task, matter, "interval")).toBe(true);
    }
    expect(replacesRoutineTrigger({ ...plain, botId: null }, matter, "interval")).toBe(false);
    expect(replacesRoutineTrigger(null, matter, "interval")).toBe(false);
    expect(routineTriggerToSave(guarded, matter, schedule, bot.projectId)).toEqual(options);
    expect(
      routineTriggerToSave(plain, routineTriggerDraft(plain), schedule, bot.projectId),
    ).toBeNull();
    expect(routineScheduleFromDraft(draft, routineTriggerDraft(event), guarded)).toMatchObject({
      type: "webhook",
      signature: null,
      filters: [],
    });
    expect(routineScheduleFromDraft(draft, routineTriggerDraft(watch), guarded)).toEqual(
      watch.schedule,
    );
  });

  it("blocks changed scopes in either direction without treating a watch check as an edit", () => {
    expect(
      routineBindingChanged(watch, { ...watch, runCount: 1, schedule: { ...watch.schedule } }),
    ).toBe(false);
    expect(routineBindingChanged(legacyTask, routine)).toBe(true);
    expect(routineBindingChanged(routine, legacyTask)).toBe(true);
    expect(
      routineBindingChanged(event, {
        ...event,
        matterTrigger: { ...event.matterTrigger, projectId: null },
      }),
    ).toBe(true);
    expect(
      routineBindingChanged(watch, {
        ...watch,
        matterTrigger: { ...watch.matterTrigger, extract: { kind: "page" } },
      }),
    ).toBe(true);
    expect(
      routineBindingChanged(gmail, {
        ...gmail,
        matterTrigger: { ...gmail.matterTrigger, query: "urgent" },
      }),
    ).toBe(true);
    expect(routineBindingChanged(gmail, { ...gmail, botId: "other" })).toBe(true);
  });
});
