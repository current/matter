import {
  awaitingTaskIds as awaitingTaskIdsFor,
  taskThreadState as taskThreadStateFor,
} from "@t3tools/client-runtime/matter/tasks";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { MatterTask } from "@t3tools/contracts/matterTasks";

import { resolveThreadListRowStatus } from "@t3tools/client-runtime/state/thread-status";

export {
  applyTaskMoves,
  describeTaskDueDate,
  groupTasksByStatus,
  isTaskOverdue,
  listViewTasks,
  localIsoDate,
  openTaskCount,
  planTaskMove,
  sortTasks,
  splitAwaitingTasks,
  taskPrompt,
  type MatterTaskThreadState,
} from "@t3tools/client-runtime/matter/tasks";

/** The linked thread's state, read through the sidebar's row status. */
export function taskThreadState(thread: EnvironmentThreadShell | null) {
  return taskThreadStateFor(thread, resolveThreadListRowStatus);
}

/** Ids of open tasks whose linked thread is waiting on the user, read from every thread shell. */
export function awaitingTaskIds(
  tasks: ReadonlyArray<MatterTask>,
  threads: ReadonlyArray<EnvironmentThreadShell>,
): ReadonlySet<string> {
  return awaitingTaskIdsFor(tasks, threads, resolveThreadListRowStatus);
}
