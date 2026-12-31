import {
  EnvironmentId,
  MessageId,
  ProjectId,
  RunId,
  RuntimeRequestId,
  ScheduledTaskId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import {
  matterBotMainThreadId,
  matterBotTopicThreadId,
  type MatterBot,
} from "@t3tools/contracts/matterNativeBots";
import type { MatterTask } from "@t3tools/contracts/matterTasks";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";
import { presentThreadShell } from "../state/models.ts";
import { v2ThreadShell } from "../state/orchestrationV2TestFixtures.ts";
import { buildBotDayBrief } from "./botWatch.ts";

const environmentId = EnvironmentId.make("home");
const otherHost = EnvironmentId.make("away");
const id = "d8c3e76b-dbb9-4b26-8e86-a72867b597dd";
const main = matterBotMainThreadId(id);
const topic = matterBotTopicThreadId("design");
const { projectId, providerInstanceId, modelSelection } = v2ThreadShell;
const otherProject = ProjectId.make("other");
const now = "2026-03-08T08:30:00.000Z";
const start = "2026-03-08T07:00:00.000Z";
const runId = RunId.make("run");
const bot: MatterBot = {
  id,
  mainThreadId: main,
  name: "Ada",
  handle: "ada",
  rolePrompt: "private",
  enabled: true,
  projectId,
  providerInstanceId,
  model: modelSelection.model,
  options: [],
  usageCap: null,
  grants: { delegate: false, createBots: false, browser: false, messageBots: false },
  avatar: { kind: "mascot", shape: 0, color: "white" },
  createdAt: start,
  createdBy: "user",
  archivedAt: null,
};

function shell(threadId = main, fields: Partial<OrchestrationV2ThreadShell> = {}) {
  return presentThreadShell(environmentId, {
    ...v2ThreadShell,
    id: threadId,
    title: "Design",
    lineage: { ...v2ThreadShell.lineage, rootThreadId: main },
    ...fields,
  });
}

const task: MatterTask = {
  id: "one",
  title: "Submit",
  note: "private",
  status: "todo",
  order: 0,
  priority: "none",
  projectId,
  dueDate: "2026-03-08",
  linkedThreadRef: { environmentId, threadId: topic },
  createdByThreadRef: { environmentId, threadId: main },
  model: null,
  effort: null,
  providerInstanceId: null,
  workspaceMode: "local",
  interactionMode: "default",
  createdAt: start,
  updatedAt: start,
  completedAt: null,
};
const routine: ScheduledTask = {
  id: ScheduledTaskId.make("daily"),
  title: "Daily",
  prompt: "private",
  sendMode: "queue",
  enabled: true,
  botId: id,
  threadId: main,
  projectId,
  schedule: { type: "interval", everyMs: 3600000 },
  modelSelection,
  workspaceStrategy: { type: "root" },
  runtimeMode: "approval-required",
  interactionMode: "default",
  createdBy: "user",
  creationSource: "web",
  createdAt: start,
  updatedAt: start,
  nextRunAt: null,
  lastRunAt: start,
  lastRunStatus: "succeeded",
  lastRunError: null,
  runCount: 1,
};
const watch = { checkedAt: now, changedAt: null, failures: 0, error: null, preview: "private" };
const turn = {
  startedAt: start,
  threadId: main,
  runId,
  messageId: MessageId.make("message"),
  status: "accepted",
} as const;
const completed = {
  latestRunId: runId,
  status: "completed",
  latestRunStartedAt: DateTime.makeUnsafe(start),
  latestRunCompletedAt: DateTime.makeUnsafe(now),
} as const;

function brief(input: Partial<Parameters<typeof buildBotDayBrief>[0]>) {
  return buildBotDayBrief({
    environmentId,
    nowMs: Date.parse(now),
    timeZone: "America/Chicago",
    bots: [bot],
    shells: [shell(), shell(topic)],
    routines: null,
    tasks: null,
    ...input,
  });
}

describe("Today", () => {
  it("requires a live canonical Main and keeps only its direct topics on this host and project", () => {
    const plan = { hasActionableProposedPlan: true };
    const root = shell(main, plan);
    const direct = shell(topic, plan);
    const shells = [
      direct,
      root,
      { ...direct, environmentId: otherHost, title: "Foreign" },
      shell(matterBotTopicThreadId("moved"), { ...plan, projectId: otherProject }),
      shell(matterBotTopicThreadId("hidden"), { ...plan, archivedAt: DateTime.makeUnsafe(now) }),
      shell(matterBotTopicThreadId("fork"), {
        ...plan,
        lineage: { ...root.lineage, parentThreadId: main, relationshipToParent: "fork" },
      }),
      shell(matterBotTopicThreadId("import"), { ...plan, historyOrigin: "v1_import" }),
      shell(matterBotTopicThreadId("leaving"), {
        ...plan,
        handoff: { state: "departing", handoffId: "move", environmentId: otherHost, label: "Away" },
      }),
      shell(ThreadId.make("matter-room-room"), plan),
    ];
    expect(
      brief({ bots: [{ ...bot, projectId: null }], shells }).map((r) => [r.threadId, r.title]),
    ).toEqual([
      [main, "Ada"],
      [topic, "Design"],
    ]);
    expect(brief({ shells: [direct, { ...root, environmentId: otherHost }] })).toEqual([]);
    for (const invalid of [
      { projectId: otherProject },
      { mainThreadId: topic },
      { mainThreadId: null },
      { enabled: false },
      { archivedAt: now },
    ]) {
      expect(brief({ shells, bots: [{ ...bot, ...invalid }] })).toEqual([]);
    }
  });

  it("retains unanswered decisions across midnight and respects snooze until a new request wakes it", () => {
    const request = {
      id: RuntimeRequestId.make("question"),
      kind: "user_input",
      createdAt: DateTime.makeUnsafe("2026-03-07T23:00:00Z"),
    } as const;
    const question = shell(topic, { pendingRuntimeRequest: request });
    const snoozed = { ...question, snoozedAt: start, snoozedUntil: "2026-03-09T00:00:00Z" };
    const approval = { ...shell(), pendingSubagentRequest: "approval" as const };
    expect(brief({ shells: [question, approval] }).map((r) => r.kind)).toEqual([
      "approval",
      "input",
    ]);
    expect(brief({ shells: [shell(), snoozed], tasks: [task] })).toEqual([]);
    expect(brief({ shells: [shell(), { ...snoozed, pendingUserInputAt: now }] })).toMatchObject([
      { kind: "input", at: now },
    ]);
    expect(brief({ shells: [shell(), { ...question, settledOverride: "settled" }] })).toEqual([]);
  });

  it("uses real local calendar days through DST and never infers a task binding from its creator", () => {
    const tasks: MatterTask[] = [
      task,
      task,
      { ...task, id: "soon", dueDate: "2026-03-15" },
      { ...task, id: "later", dueDate: "2026-03-16" },
      { ...task, id: "old", dueDate: "2026-03-07" },
      { ...task, id: "invalid", dueDate: "2026-02-30" },
      { ...task, id: "closed", status: "done" },
      { ...task, id: "unbound", linkedThreadRef: null },
      { ...task, id: "wrong", projectId: otherProject },
      { ...task, id: "foreign", linkedThreadRef: { environmentId: otherHost, threadId: main } },
    ];
    expect(brief({ tasks })[0]?.linkedChatTitle).toBe("Design");
    expect(brief({ tasks }).map((r) => [r.kind, r.at, r.threadId])).toEqual([
      ["overdue", "2026-03-07", topic],
      ["dueToday", "2026-03-08", topic],
      ["upcoming", "2026-03-15", topic],
    ]);
    expect(brief({ tasks: [task], timeZone: "Pacific/Honolulu" })).toMatchObject([
      { kind: "upcoming" },
    ]);
  });

  it("ranks decisions before the row limit and breaks deadline ties by identity", () => {
    const tasks = Array.from({ length: 105 }, (_, index) => ({ ...task, id: String(index) }));
    const shells = [shell(main, { hasActionableProposedPlan: true }), shell(topic)];
    const rows = brief({ tasks, shells });
    expect(rows).toHaveLength(100);
    expect(rows[0]?.kind).toBe("plan");
    expect(brief({ tasks: tasks.reverse(), shells })).toEqual(rows);
  });

  it("rejects synthetic completion times, superseded activity, and scheduler success without a reply", () => {
    const { latestRunCompletedAt: updatedAt, ...old } = completed;
    for (const fields of [
      { ...old, updatedAt },
      { ...completed, latestUserMessageAt: DateTime.makeUnsafe("2026-03-08T08:30:01Z") },
      { ...completed, latestRunCompletedAt: DateTime.makeUnsafe("2026-03-08T05:59:59Z") },
      { ...completed, status: "cancelled" as const },
    ])
      expect(brief({ shells: [shell(main, fields)], routines: [routine] })).toEqual([]);
    expect(brief({ shells: [shell(main, completed)] })).toMatchObject([
      { kind: "completed", at: now, routineId: null },
    ]);
  });

  it("tracks a routine's original start, suppresses its shell duplicate and keeps review marks scoped", () => {
    const incident = {
      id: "miss",
      kind: "missed",
      occurredAt: start,
      observedAt: now,
      recoveredAt: null,
      count: 1,
    } as const;
    const failed = { ...turn, status: "failed" } as const;
    const delivery = {
      ...routine,
      matterIncident: incident,
      matterWatch: { ...watch, lastTurn: failed, lastProblem: failed },
    };
    const shells = [shell(main, { ...completed, status: "failed" })];
    const retry = {
      ...turn,
      messageId: MessageId.make("retry"),
      runId: RunId.make("retry-run"),
      startedAt: now,
      status: "completed",
    } as const;
    const recovered = {
      ...delivery,
      matterWatch: {
        ...delivery.matterWatch,
        retry: { sourceMessageId: turn.messageId, turn: retry },
      },
    };
    expect(brief({ shells, routines: [recovered] }).map((row) => [row.kind, row.at])).toEqual([
      ["missed", start],
      ["completed", now],
    ]);
    expect(
      brief({ shells, routines: [delivery, delivery] }).map((r) => [r.kind, r.at, r.routineId]),
    ).toEqual([
      ["missed", start, routine.id],
      ["replyFailed", start, routine.id],
    ]);
    expect(
      brief({ shells, routines: [delivery], isReviewed: (_, source) => source === "turn" }),
    ).toMatchObject([{ kind: "missed" }]);
    expect(
      brief({ routines: [{ ...routine, matterWatch: { ...watch, lastTurn: turn } }] }),
    ).toMatchObject([{ kind: "running", at: start }]);
    expect(
      brief({ shells, routines: [{ ...routine, matterWatch: { ...watch, lastTurn: turn } }] }),
    ).toMatchObject([{ kind: "replyFailed", at: start, routineId: routine.id }]);
    const finished = {
      ...routine,
      matterWatch: { ...watch, lastTurn: { ...turn, status: "completed" as const } },
    };
    expect(brief({ shells: [shell(main, completed)], routines: [finished] })).toMatchObject([
      { kind: "completed", at: start, routineId: routine.id },
    ]);
    expect(
      brief({
        shells: [shell(main, { ...completed, status: "rolled_back" })],
        routines: [finished],
      }),
    ).toEqual([]);
  });

  it("keeps recovery informational, hides reviewed incidents and never exposes watch details", () => {
    const incident = {
      id: "check",
      kind: "gmail_check_failed",
      occurredAt: start,
      observedAt: start,
      recoveredAt: null,
      count: 1,
    } as const;
    const check = {
      ...routine,
      title: "Inbox · private@example.org",
      matterWatch: { ...watch, failures: 1, error: "private" },
      matterIncident: incident,
    };
    const rows = brief({ routines: [check] });
    expect(rows).toMatchObject([{ kind: "checkFailed" }]);
    expect(JSON.stringify(rows)).not.toContain("private");
    expect(brief({ routines: [check], isReviewed: () => true })).toEqual([]);
    expect(
      brief({
        routines: [
          { ...check, matterWatch: watch, matterIncident: { ...incident, recoveredAt: now } },
        ],
        isReviewed: () => true,
      }),
    ).toMatchObject([{ kind: "recovered", at: now }]);
  });

  it("keeps only enabled, bound future slots on the viewer's 25-hour day", () => {
    const next = { ...routine, nextRunAt: "2026-11-02T05:59:59.000Z" };
    const withId = (id: string, fields: Partial<ScheduledTask>) => ({
      ...next,
      id: ScheduledTaskId.make(id),
      ...fields,
    });
    const routines = [
      next,
      withId("off", { enabled: false }),
      withId("blocked", { blockedByPolicy: "policy" }),
      withId("wrong", { projectId: otherProject }),
      withId("topic", { threadId: topic }),
      withId("unbound", { botId: null }),
      withId("tomorrow", { nextRunAt: "2026-11-02T06:00:00Z" }),
      withId("watch", {
        nextRunAt: "2026-11-01T01:15:00-06:00",
        matterTrigger: { type: "watch", url: "https://example.org", extract: { kind: "page" } },
      }),
    ];
    expect(
      brief({ routines, nowMs: Date.parse("2026-11-01T01:45:00-05:00") }).map((r) => [
        r.kind,
        r.at,
      ]),
    ).toEqual([
      ["nextCheck", "2026-11-01T07:15:00.000Z"],
      ["nextRun", next.nextRunAt],
    ]);
  });
});
