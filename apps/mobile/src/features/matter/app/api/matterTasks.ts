import type { MatterTaskListResponse } from "@t3tools/contracts";

import { useMachinesJson } from "./matterHttp";

/** Each connected machine's task board (`/api/mattr/tasks`). */
export function useMachineTasks(reloadKey: number) {
  const { loading, machines, failed } = useMachinesJson<MatterTaskListResponse>(
    "/api/mattr/tasks",
    reloadKey,
  );
  return {
    loading,
    failed,
    machines: machines.map((machine) => ({
      environmentId: machine.environmentId,
      label: machine.label,
      tasks: machine.value.tasks,
    })),
  };
}
