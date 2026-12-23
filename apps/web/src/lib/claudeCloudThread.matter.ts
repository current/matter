import { claudeCloudAccountInstanceId, type ScopedThreadRef } from "@t3tools/contracts";

import { useQuietThreadShellSelector } from "../state/entities";

/** Whether the thread runs in a Claude Cloud session rather than on its environment's machine. */
export const useIsClaudeCloudThread = (ref: ScopedThreadRef | null): boolean =>
  useQuietThreadShellSelector(
    ref,
    (thread) =>
      thread !== null &&
      claudeCloudAccountInstanceId(thread.modelSelection.instanceId) !== undefined,
  );
