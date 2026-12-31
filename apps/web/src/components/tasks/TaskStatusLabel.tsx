import type { MatterTaskStatus } from "@t3tools/contracts/matterTasks";
import { useGT } from "gt-react";

export function useTaskStatusLabel() {
  const gt = useGT();
  return (status: MatterTaskStatus) => {
    switch (status) {
      case "todo":
        return gt({ context: "task board column" })`To Do`;
      case "in_progress":
        return gt({ context: "task board column" })`In Progress`;
      case "in_review":
        return gt({ context: "task board column" })`In Review`;
      case "done":
        return gt({ context: "task board column" })`Done`;
    }
  };
}
