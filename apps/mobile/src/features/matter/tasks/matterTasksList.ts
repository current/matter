import { plainErrorText } from "@t3tools/client-runtime/matter/plain-error";
import {
  awaitingTaskIds,
  completedTasks,
  describeTaskDueDate,
  isTaskOverdue,
  sortTasks,
  taskThreadKey,
  taskThreadState,
  type MatterTaskThreadState,
} from "@t3tools/client-runtime/matter/tasks";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  MatterTask,
  MatterTaskPriority,
  MatterTaskStatus,
} from "@t3tools/contracts/matterTasks";
import { msg, type Msg } from "gt-react-native";

import type { MessageResolver } from "../../../i18n/messages";
import { matterRowStatus } from "@t3tools/client-runtime/matter/timeline-feed";
import { isMatterTasksApiError, isMatterTasksUnreachable } from "./matterTasksWire";

/** A task with the environment whose server keeps it: each server holds its own list. */
export interface MatterTaskEntry {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly task: MatterTask;
}

export function matterTaskEntryKey(environmentId: string, taskId: string): string {
  return `${environmentId}\u0000${taskId}`;
}

export type MatterTaskSectionId = "awaiting" | Exclude<MatterTaskStatus, "done"> | "done";

interface MatterTaskSection {
  readonly id: MatterTaskSectionId;
  readonly entries: ReadonlyArray<MatterTaskEntry>;
}

/** The mobile list: Awaiting you first, then the board's columns, finished tasks last. */
export function buildMatterTaskSections(
  entries: ReadonlyArray<MatterTaskEntry>,
  awaitingKeys: ReadonlySet<string>,
): ReadonlyArray<MatterTaskSection> {
  const byTask = new Map(entries.map((entry) => [entry.task, entry]));
  const ordered = (tasks: ReadonlyArray<MatterTask>) =>
    tasks.flatMap((task) => {
      const entry = byTask.get(task);
      return entry ? [entry] : [];
    });
  const sorted = ordered(sortTasks(entries.map((entry) => entry.task)));
  const open = sorted.filter((entry) => entry.task.status !== "done");
  const sections: MatterTaskSection[] = [
    { id: "awaiting", entries: open.filter((entry) => awaitingKeys.has(entry.key)) },
    ...(["todo", "in_progress", "in_review"] as const).map((status) => ({
      id: status,
      entries: open.filter((entry) => entry.task.status === status && !awaitingKeys.has(entry.key)),
    })),
    { id: "done", entries: ordered(completedTasks(entries.map((entry) => entry.task))) },
  ];
  return sections.filter((section) => section.entries.length > 0);
}

/** Keys of open tasks whose linked thread waits on the user, read as the thread list does. */
export function awaitingTaskKeys(
  entries: ReadonlyArray<MatterTaskEntry>,
  threads: ReadonlyArray<EnvironmentThreadShell>,
): ReadonlySet<string> {
  const ids = awaitingTaskIds(
    entries.map((entry) => entry.task),
    threads,
    matterRowStatus,
  );
  return new Set(entries.filter((entry) => ids.has(entry.task.id)).map((entry) => entry.key));
}

export interface MatterLinkedThread {
  readonly thread: EnvironmentThreadShell;
  readonly state: MatterTaskThreadState;
  readonly label: string;
}

/** The task's linked thread and what it is doing, or null when the thread is not loaded. */
export function linkedTaskThread(
  task: MatterTask,
  threadsByKey: ReadonlyMap<string, EnvironmentThreadShell>,
  resolve: MessageResolver,
): MatterLinkedThread | null {
  if (task.linkedThreadRef === null) return null;
  const thread = threadsByKey.get(taskThreadKey(task.linkedThreadRef)) ?? null;
  if (thread === null) return null;
  const state = taskThreadState(thread, matterRowStatus);
  return { thread, state, label: taskThreadStateLabel(state, thread, resolve) };
}

export function indexThreadsForTasks(
  threads: ReadonlyArray<EnvironmentThreadShell>,
): ReadonlyMap<string, EnvironmentThreadShell> {
  return new Map(
    threads.map((thread) => [
      taskThreadKey({ environmentId: thread.environmentId, threadId: thread.id }),
      thread,
    ]),
  );
}

function taskThreadStateLabel(
  state: MatterTaskThreadState,
  thread: EnvironmentThreadShell,
  resolve: MessageResolver,
): string {
  switch (state) {
    case "running":
      return resolve(msg({ context: "an agent thread is working on a task" })`Running`);
    case "needs":
      switch (matterRowStatus(thread)) {
        case "approval":
          return resolve(msg({ context: "a task's thread waits for an approval" })`Approval`);
        case "input":
          return resolve(msg({ context: "a task's thread asks the user a question" })`Question`);
        case "limited":
          return resolve(msg("Usage limit"));
        default:
          return resolve(msg("Needs you"));
      }
    case "plan":
      return resolve(msg("Plan ready"));
    case "done":
      return resolve(msg({ context: "an agent thread finished its work" })`Done`);
    case "blocked":
      return resolve(
        msg({
          context: "a thread's agent stopped on something it was not allowed to do",
        })`Blocked`,
      );
    case "failed":
      return resolve(msg({ context: "an agent thread stopped with an error" })`Failed`);
    default:
      return resolve(msg({ context: "an agent thread is not working right now" })`Idle`);
  }
}

const SECTION_TITLE: Record<MatterTaskSectionId, string | Msg> = {
  awaiting: msg({ context: "task list section, tasks whose agent needs the user" })`Awaiting you`,
  todo: msg({ context: "task status and list section" })`To do`,
  in_progress: msg({ context: "task status and list section" })`In progress`,
  in_review: msg({ context: "task status and list section" })`In review`,
  done: msg({ context: "task status and list section, finished tasks" })`Done`,
};

export function matterTaskSectionTitle(id: MatterTaskSectionId, resolve: MessageResolver): string {
  return resolve(SECTION_TITLE[id]);
}

export const MATTER_TASK_STATUS_OPTIONS = ["todo", "in_progress", "in_review", "done"] as const;

export function matterTaskStatusLabel(status: MatterTaskStatus, resolve: MessageResolver): string {
  return resolve(SECTION_TITLE[status]);
}

const PRIORITY_LABEL: Record<MatterTaskPriority, string | Msg> = {
  none: msg({ context: "task priority" })`None`,
  low: msg({ context: "task priority" })`Low`,
  medium: msg({ context: "task priority" })`Medium`,
  high: msg({ context: "task priority" })`High`,
};

export function matterTaskPriorityLabel(
  priority: MatterTaskPriority,
  resolve: MessageResolver,
): string {
  return resolve(PRIORITY_LABEL[priority]);
}

/** Reminders' marks: one to three exclamation points before the title. */
export function matterTaskPriorityMark(priority: MatterTaskPriority): string | null {
  return priority === "high"
    ? "!!!"
    : priority === "medium"
      ? "!!"
      : priority === "low"
        ? "!"
        : null;
}

interface MatterTaskDueLabel {
  readonly label: string;
  readonly overdue: boolean;
}

export function matterTaskDueLabel(
  task: Pick<MatterTask, "dueDate" | "status">,
  today: Date,
  resolve: MessageResolver,
): MatterTaskDueLabel | null {
  if (task.dueDate === null) return null;
  const due = describeTaskDueDate(task.dueDate, today);
  const label =
    due.relativeDays === 0
      ? resolve(msg({ context: "task due date" })`Today`)
      : due.relativeDays === 1
        ? resolve(msg({ context: "task due date" })`Tomorrow`)
        : due.relativeDays === -1
          ? resolve(msg({ context: "task due date" })`Yesterday`)
          : due.label;
  return { label, overdue: isTaskOverdue(task, today) };
}

export interface MatterTaskDetailPart {
  readonly kind: "due" | "project" | "agent" | "server";
  readonly text: string;
  /** Overdue dates read in red; a thread's state takes its tone. */
  readonly tone: "overdue" | MatterTaskThreadState | null;
}

/** Line 2 of a row: due date, project, the agent's state, and the machine when there are several. */
export function matterTaskRowDetail(input: {
  readonly due: MatterTaskDueLabel | null;
  readonly projectTitle: string | null;
  readonly linked: MatterLinkedThread | null;
  readonly environmentLabel: string | null;
}): ReadonlyArray<MatterTaskDetailPart> {
  const parts: Array<MatterTaskDetailPart | null> = [
    input.due
      ? { kind: "due", text: input.due.label, tone: input.due.overdue ? "overdue" : null }
      : null,
    input.projectTitle ? { kind: "project", text: input.projectTitle, tone: null } : null,
    input.linked ? { kind: "agent", text: input.linked.label, tone: input.linked.state } : null,
    input.environmentLabel ? { kind: "server", text: input.environmentLabel, tone: null } : null,
  ];
  return parts.filter((part): part is MatterTaskDetailPart => part !== null);
}

/** Why a machine's list didn't load. What failed was reading it, so it never speaks of a change. */
export function describeMatterTasksLoadError(error: unknown, resolve: MessageResolver): string {
  if (isMatterTasksApiError(error)) {
    if (error.status === 401 || error.status === 403)
      return resolve(msg("This device isn't allowed to see the tasks on this machine."));
    return resolve(msg`The machine couldn't load its tasks (${{ status: error.status }}).`);
  }
  return describeMatterTaskError(error, resolve);
}

/** What went wrong with a change to a task, in words for an alert. */
export function describeMatterTaskError(error: unknown, resolve: MessageResolver): string {
  if (isMatterTasksUnreachable(error)) {
    return resolve(msg("Couldn't reach the server. Check its connection and try again."));
  }
  if (isMatterTasksApiError(error)) {
    if (error.status === 404) return resolve(msg("This task no longer exists."));
    if (error.status === 401 || error.status === 403) {
      return resolve(msg("This device isn't allowed to change tasks on this server."));
    }
    return resolve(msg`The server couldn't save the change (${{ status: error.status }}).`);
  }
  return plainErrorText(
    error,
    resolve,
    resolve(msg("The server's reply didn't make sense. Update Matter on your computer.")),
  );
}
