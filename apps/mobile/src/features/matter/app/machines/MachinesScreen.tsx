import { useGT, useMessages } from "gt-react-native";

import { useRemoteConnectionStatus } from "../../../../state/use-remote-environment-registry";
import {
  useMatterNavigation,
  useMatterRootNavigation,
  type SettingsStackParamList,
} from "../navigation/matterRoutes";
import { MRow, MSection } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { MStatusDot } from "../ui/MStatusDot";
import { machineStatus } from "./machineStatus";
import { MatterConnectSection } from "./MatterConnectSection";

/** Every machine this device can reach: local network, tailnet, or Matter Connect. */
export function MachinesScreen() {
  const gt = useGT();
  const m = useMessages();
  const navigation = useMatterNavigation<SettingsStackParamList>();
  const root = useMatterRootNavigation();
  const { connectedEnvironments } = useRemoteConnectionStatus();
  return (
    <MGroupedScreen>
      <MSection
        header={gt("On this device")}
        footer={gt("Matter keeps each machine's chats in sync while it's on and reachable.")}
      >
        {connectedEnvironments.map((machine) => {
          const status = machineStatus(machine, m);
          return (
            <MRow
              key={machine.environmentId}
              leading={<MStatusDot tone={status.tone} />}
              title={machine.environmentLabel}
              subtitle={`${status.label} · ${
                machine.isRelayManaged ? "Matter Connect" : machine.displayUrl
              }`}
              subtitleLines={1}
              onPress={() =>
                navigation.navigate("Machine", { environmentId: machine.environmentId })
              }
            />
          );
        })}
        <MRow
          action
          title={gt("Add Machine…")}
          accessory="none"
          onPress={() => root.navigate("PairMachine")}
        />
      </MSection>
      <MatterConnectSection />
    </MGroupedScreen>
  );
}
