import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { claudeCloudAccountInstanceId } from "@t3tools/contracts/matterClaudeCloudInstances";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";

import { useQuietThreadShellSelector } from "../state/entities";

export const isClaudeCloudThread = (thread: {
  readonly modelSelection: Pick<ModelSelection, "instanceId">;
}): boolean => claudeCloudAccountInstanceId(thread.modelSelection.instanceId) !== undefined;

/** Whether the thread runs in a Claude Cloud session rather than on its environment's machine. */
export const useIsClaudeCloudThread = (ref: ScopedThreadRef | null): boolean =>
  useQuietThreadShellSelector(ref, (thread) => thread !== null && isClaudeCloudThread(thread));
