import { AuthOrchestrationOperateScope, type EnvironmentId } from "@t3tools/contracts";

import { useEnvironmentScope, useEnvironmentScopeDenied } from "../../../../../state/session";
import { useChatTranscript } from "../ChatTranscriptContext";

/** Whether this device may answer for the chat's machine; "connecting" until the host says. */
export type OperateAccess = "granted" | "denied" | "connecting" | "read-only";

export function useOperateAccess(environmentId: EnvironmentId): OperateAccess {
  const granted = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const denied = useEnvironmentScopeDenied(environmentId, AuthOrchestrationOperateScope);
  const { canAnswer } = useChatTranscript();
  if (granted && !canAnswer) return "read-only";
  return granted ? "granted" : denied ? "denied" : "connecting";
}
