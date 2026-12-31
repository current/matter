import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import { useRemoteConnectionStatus } from "../../../../state/use-remote-environment-registry";
import { useMatterRoute, type SettingsStackParamList } from "../navigation/matterRoutes";
import { MGroupedScreen } from "../ui/MScreen";
import { MachinePermissionsList } from "./MachineRoutesSection";

/** What this device may do on one machine, scope by scope. */
export function MachinePermissionsScreen() {
  const route = useMatterRoute<SettingsStackParamList, "MachinePermissions">();
  const environmentId = route.params.environmentId as EnvironmentId;
  const { connectedEnvironments } = useRemoteConnectionStatus();
  const machine = connectedEnvironments.find((entry) => entry.environmentId === environmentId);
  return (
    <MGroupedScreen>
      <MachinePermissionsList
        environmentId={environmentId}
        connected={machine?.isEnabled === true && machine.connectionState === "connected"}
      />
    </MGroupedScreen>
  );
}
