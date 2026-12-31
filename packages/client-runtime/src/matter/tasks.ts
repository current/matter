// oxlint-disable effecttsgo/global-date -- Due dates are local calendar days, read outside an Effect runtime.
import type {
  MatterTask,
  MatterTaskMove,
  MatterTaskStatus,
  MatterTaskThreadRef,
} from "@t3tools/contracts/matterTasks";
import type { ProviderOptionChoice } from "@t3tools/contracts/model";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ServerProvider, ServerProviderModel } from "@t3tools/contracts/server";

import { isReasoningSelect } from "../modelTraits.ts";
import type { EnvironmentThreadShell } from "../state/models.ts";
import { resolveProviderInstanceDisplayName } from "../state/providerInstanceDisplay.ts";
import type { MatterRowStatusInput } from "./timelineFeed.ts";

/** Matter Tasks rules shared by web's Tasks page and the mobile Tasks tab. */

const STATUS_RANK: Record<MatterTaskStatus, number> = {
  todo: 0,
  in_progress: 1,
  in_review: 2,
  done: 3,
};

export function sortTasks(tasks: ReadonlyArray<MatterTask>): MatterTask[] {
  return [...tasks].sort(
    (a, b) =>
      STATUS_RANK[a.status] - STATUS_RANK[b.status] ||
      a.order - b.order ||
      a.createdAt.localeCompare(b.createdAt),
  );
}

export function groupTasksByStatus(
  tasks: ReadonlyArray<MatterTask>,
): Record<MatterTaskStatus, MatterTask[]> {
  const groups: Record<MatterTaskStatus, MatterTask[]> = {
    todo: [],
    in_progress: [],
    in_review: [],
    done: [],
  };
  for (const task of sortTasks(tasks)) groups[task.status].push(task);
  return groups;
}

/** The list view: every open task first, then finished ones, each in board order. */
export function listViewTasks(tasks: ReadonlyArray<MatterTask>, showCompleted: boolean) {
  const sorted = sortTasks(tasks);
  return {
    open: sorted.filter((task) => task.status !== "done"),
    completed: showCompleted ? completedTasks(sorted) : [],
    completedCount: sorted.filter((task) => task.status === "done").length,
  };
}

/** Finished tasks, the most recently finished first. */
export function completedTasks(tasks: ReadonlyArray<MatterTask>): MatterTask[] {
  return tasks
    .filter((task) => task.status === "done")
    .sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? ""));
}

export function openTaskCount(tasks: ReadonlyArray<MatterTask>): number {
  return tasks.filter((task) => task.status !== "done").length;
}

/**
 * Moves `taskId` into `status` before `beforeId` (or to the end), giving it an order between its
 * new neighbours so only the moved task changes. Returns null when nothing would move.
 */
export function planTaskMove(
  tasks: ReadonlyArray<MatterTask>,
  taskId: string,
  status: MatterTaskStatus,
  beforeId: string | null,
): MatterTaskMove | null {
  const task = tasks.find((candidate) => candidate.id === taskId);
  if (!task || beforeId === taskId) return null;
  const column = groupTasksByStatus(tasks)[status].filter((candidate) => candidate.id !== taskId);
  const index =
    beforeId === null ? column.length : column.findIndex((candidate) => candidate.id === beforeId);
  const insertAt = index === -1 ? column.length : index;
  const previous = column[insertAt - 1];
  const next = column[insertAt];
  const order =
    previous && next
      ? (previous.order + next.order) / 2
      : previous
        ? previous.order + 1
        : next
          ? next.order - 1
          : 0;
  if (task.status === status) {
    const current = groupTasksByStatus(tasks)[status];
    const currentIndex = current.findIndex((candidate) => candidate.id === taskId);
    if (
      current[currentIndex - 1]?.id === previous?.id &&
      current[currentIndex + 1]?.id === next?.id
    ) {
      return null;
    }
  }
  return { id: taskId, status, order };
}

/** Applies moves the way the server does, so a drag shows its result before the reply. */
export function applyTaskMoves(
  tasks: ReadonlyArray<MatterTask>,
  moves: ReadonlyArray<MatterTaskMove>,
  now: string,
): MatterTask[] {
  const byId = new Map(moves.map((move) => [move.id, move]));
  return tasks.map((task) => {
    const move = byId.get(task.id);
    if (!move) return task;
    return {
      ...task,
      status: move.status,
      order: move.order,
      updatedAt: now,
      completedAt:
        move.status === "done" ? (task.status === "done" ? task.completedAt : now) : null,
    };
  });
}

/** The opening prompt a task hands its agent: the title, then the note when there is one. */
export function taskPrompt(task: Pick<MatterTask, "title" | "note">): string {
  const note = task.note.trim();
  return note.length === 0 ? task.title : `${task.title}\n\n${note}`;
}

export type MatterTaskThreadState =
  | "running"
  | "needs"
  | "blocked"
  | "plan"
  | "done"
  | "failed"
  | "idle";

/** The parts of a thread shell a task's state reads. */
export type MatterTaskThreadShell = Pick<
  EnvironmentThreadShell,
  "environmentId" | "id" | "runtime" | "latestRun" | "interactionMode" | "hasActionableProposedPlan"
>;

/**
 * A thread's row status as the calling client's thread list resolves it (web's sidebar status,
 * mobile's list status), so a task reads its thread the way that client's other lists do.
 */
export type MatterTaskRowStatusResolver<T> = (thread: T) => MatterRowStatusInput;

function isLatestRunSettled(
  latestRun: EnvironmentThreadShell["latestRun"],
  runtime: EnvironmentThreadShell["runtime"],
): boolean {
  if (latestRun === null) return false;
  switch (latestRun.status) {
    case "preparing":
    case "queued":
    case "starting":
    case "running":
    case "waiting":
      return false;
  }
  return runtime?.activeRunId !== latestRun.runId;
}

export function taskThreadState<T extends MatterTaskThreadShell>(
  thread: T | null,
  resolveStatus: MatterTaskRowStatusResolver<T>,
): MatterTaskThreadState {
  if (thread === null) return "idle";
  const status = resolveStatus(thread);
  switch (status) {
    case "approval":
    case "action":
    case "input":
    case "request":
    case "limited":
      return "needs";
    case "preparing":
    case "working":
      return "running";
    case "blocked":
      return "blocked";
    case "failed":
      return "failed";
  }
  if (status === "waiting" && thread.runtime?.status === "running") return "running";
  if (
    thread.interactionMode === "plan" &&
    thread.hasActionableProposedPlan &&
    isLatestRunSettled(thread.latestRun, thread.runtime)
  ) {
    return "plan";
  }
  return status === "ready" && thread.latestRun?.status === "completed" ? "done" : "idle";
}

export function taskThreadKey(ref: MatterTaskThreadRef): string {
  return `${ref.environmentId}\u0000${ref.threadId}`;
}

function isTaskAwaitingYou(
  task: Pick<MatterTask, "status" | "linkedThreadRef">,
  state: MatterTaskThreadState,
): boolean {
  if (task.status === "done" || task.linkedThreadRef === null) return false;
  return state === "needs" || state === "plan" || state === "blocked" || state === "failed";
}

/** Ids of open tasks whose linked thread is waiting on the user, read from every thread shell. */
export function awaitingTaskIds<T extends MatterTaskThreadShell>(
  tasks: ReadonlyArray<MatterTask>,
  threads: ReadonlyArray<T>,
  resolveStatus: MatterTaskRowStatusResolver<T>,
): ReadonlySet<string> {
  const byKey = new Map(
    threads.map((thread) => [
      taskThreadKey({ environmentId: thread.environmentId, threadId: thread.id }),
      thread,
    ]),
  );
  const ids = new Set<string>();
  for (const task of tasks) {
    if (task.linkedThreadRef === null) continue;
    const thread = byKey.get(taskThreadKey(task.linkedThreadRef)) ?? null;
    if (isTaskAwaitingYou(task, taskThreadState(thread, resolveStatus))) ids.add(task.id);
  }
  return ids;
}

/** Splits tasks into those awaiting the user (board order) and the rest. */
export function splitAwaitingTasks(
  tasks: ReadonlyArray<MatterTask>,
  awaitingIds: ReadonlySet<string>,
) {
  const sorted = sortTasks(tasks);
  return {
    awaiting: sorted.filter((task) => awaitingIds.has(task.id)),
    rest: sorted.filter((task) => !awaitingIds.has(task.id)),
  };
}

/** Days from today (-1, 0, 1) when the date is that close, else null, plus a short label. */
export function describeTaskDueDate(
  dueDate: string,
  today: Date,
): { readonly relativeDays: -1 | 0 | 1 | null; readonly label: string } {
  const due = parseLocalIsoDate(dueDate);
  if (due === null) return { relativeDays: null, label: dueDate };
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const days = Math.round((due.getTime() - start.getTime()) / 86_400_000);
  const label = due.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(due.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }),
  });
  return { relativeDays: days === -1 || days === 0 || days === 1 ? days : null, label };
}

/** A `YYYY-MM-DD` due date as local midnight, or null when it is not one. */
export function parseLocalIsoDate(value: string): Date | null {
  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day) return null;
  return new Date(year, month - 1, day);
}

export function localIsoDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function isTaskOverdue(task: Pick<MatterTask, "dueDate" | "status">, today: Date) {
  if (task.dueDate === null || task.status === "done") return false;
  return task.dueDate < localIsoDate(today);
}

/** The status a task takes once an agent starts on it: open work moves to In progress. */
export function startedTaskStatus(status: MatterTaskStatus): MatterTaskStatus {
  return status === "todo" || status === "done" ? "in_progress" : status;
}

export interface TaskAgentChoice {
  readonly provider: ServerProvider;
  readonly model: ServerProviderModel;
  readonly effortOptionId: string | null;
  readonly effortChoices: ReadonlyArray<ProviderOptionChoice>;
  readonly effort: string | null;
}

/** Providers a task can be handed to: on, installed, signed in and offering a model. */
export function usableTaskProviders(
  providers: ReadonlyArray<ServerProvider>,
): ReadonlyArray<ServerProvider> {
  return providers.filter(
    (provider) =>
      provider.enabled &&
      provider.installed &&
      provider.status !== "disabled" &&
      provider.status !== "error" &&
      provider.auth.status !== "unauthenticated" &&
      provider.models.some((model) => !model.isLegacy),
  );
}

export function taskProviderModels(provider: ServerProvider) {
  return provider.models.filter((model) => !model.isLegacy);
}

const defaultModel = (provider: ServerProvider) =>
  taskProviderModels(provider).find((model) => model.isDefault) ?? taskProviderModels(provider)[0];

/**
 * The agent a task starts with: its own choice when that provider is still usable, else the
 * project's default model, else the first usable provider's default.
 */
export function resolveTaskAgentChoice(input: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly providerInstanceId: string | null;
  readonly model: string | null;
  readonly effort: string | null;
  readonly defaultSelection: ModelSelection | null;
}): TaskAgentChoice | null {
  const usable = usableTaskProviders(input.providers);
  const pick = (instanceId: string | null, modelSlug: string | null) => {
    const provider = usable.find((candidate) => candidate.instanceId === instanceId);
    if (!provider) return null;
    const model =
      taskProviderModels(provider).find((candidate) => candidate.slug === modelSlug) ??
      defaultModel(provider);
    return model ? { provider, model } : null;
  };
  const chosen =
    pick(input.providerInstanceId, input.model) ??
    pick(input.defaultSelection?.instanceId ?? null, input.defaultSelection?.model ?? null) ??
    (usable[0] ? pick(usable[0].instanceId, null) : null);
  if (!chosen) return null;
  const descriptor = chosen.model.capabilities?.optionDescriptors?.find(isReasoningSelect) ?? null;
  const effortChoices = descriptor?.options ?? [];
  const effort =
    effortChoices.find((choice) => choice.id === input.effort)?.id ??
    effortChoices.find((choice) => choice.id === descriptor?.currentValue)?.id ??
    effortChoices.find((choice) => choice.isDefault)?.id ??
    null;
  return {
    ...chosen,
    effortOptionId: descriptor?.id ?? null,
    effortChoices,
    effort,
  };
}

export function taskModelSelection(choice: TaskAgentChoice): ModelSelection {
  return {
    instanceId: choice.provider.instanceId,
    model: choice.model.slug,
    ...(choice.effortOptionId !== null && choice.effort !== null
      ? { options: [{ id: choice.effortOptionId, value: choice.effort }] }
      : {}),
  };
}

export function providerLabel(provider: ServerProvider): string {
  return resolveProviderInstanceDisplayName(provider);
}

export function modelLabel(model: ServerProviderModel): string {
  return model.shortName ?? model.name;
}
