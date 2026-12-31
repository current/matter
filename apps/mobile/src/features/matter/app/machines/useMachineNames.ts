import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { shortMachineNames } from "@t3tools/client-runtime/matter/host-label";
import { useMemo } from "react";

import { useWorkspaceEnvironments } from "../../../../state/workspace";

/**
 * What a list's rows call each machine. It is told apart from every machine this device knows, not
 * from the ones the list holds, or a chat's row and a bot's row would name one machine differently.
 */
export function useMachineNames(): ReadonlyMap<EnvironmentId, string> {
  const environments = useWorkspaceEnvironments();
  return useMemo(
    () =>
      shortMachineNames(
        environments.map(({ environmentId, environmentLabel }) => ({
          environmentId,
          label: environmentLabel,
        })),
      ),
    [environments],
  );
}
