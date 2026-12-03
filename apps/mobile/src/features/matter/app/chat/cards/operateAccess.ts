import { AuthOrchestrationOperateScope, type EnvironmentId } from "@t3tools/contracts";

import { useEnvironmentScope, useEnvironmentScopeDenied } from "../../../../../state/session";

/** Whether this device may answer for the chat's machine; "connecting" until the host says. */
export type OperateAccess = "granted" | "denied" | "connecting";

export function useOperateAccess(environmentId: EnvironmentId): OperateAccess {
  const granted = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const denied = useEnvironmentScopeDenied(environmentId, AuthOrchestrationOperateScope);
  return granted ? "granted" : denied ? "denied" : "connecting";
}
