import { useWindowDimensions } from "react-native";
import { useGT, useMessages } from "gt-react-native";

import { useRemoteConnectionStatus } from "../../../../state/use-remote-environment-registry";
import {
  useMatterNavigation,
  useMatterRootNavigation,
  type SettingsStackParamList,
} from "../navigation/matterRoutes";
import { MRow, MSection } from "../ui/MList";
import { MLeading } from "../settings/kit/MSettingsRows";
import { MGroupedScreen } from "../ui/MScreen";
import { MStatusDot } from "../ui/MStatusDot";
import { MSymbol } from "../ui/MSymbol";
import { machineStatus } from "./machineStatus";
import { MatterConnectSection } from "./MatterConnectSection";

/** Every machine this device can reach: local network, tailnet, or Matter Connect. */
export function MachinesScreen() {
  // At accessibility sizes the address wraps rather than cutting off.
  const wrap = useWindowDimensions().fontScale >= 1.6;
  const gt = useGT();
  const m = useMessages();
  const navigation = useMatterNavigation<SettingsStackParamList>();
  const root = useMatterRootNavigation();
  const { connectedEnvironments } = useRemoteConnectionStatus();
  return (
    <MGroupedScreen>
      <MSection
        header={gt("On This Device")}
        footer={gt("Matter keeps each machine's chats in sync while it's on and reachable.")}
        iconInset
      >
        {connectedEnvironments.map((machine) => {
          const status = machineStatus(machine, m);
          return (
            <MRow
              key={machine.environmentId}
              leading={
                <MLeading>
                  <MStatusDot tone={status.tone} />
                </MLeading>
              }
              title={machine.environmentLabel}
              subtitle={`${status.label} · ${
                machine.isRelayManaged ? "Matter Connect" : machine.displayUrl
              }`}
              subtitleLines={wrap ? undefined : 1}
              onPress={() =>
                navigation.navigate("Machine", { environmentId: machine.environmentId })
              }
            />
          );
        })}
        <MRow
          action
          leading={
            <MLeading>
              <MSymbol name="plus" size={20} color="secondaryLabel" />
            </MLeading>
          }
          title={gt("Add Machine…")}
          accessory="none"
          onPress={() => root.navigate("PairMachine")}
        />
      </MSection>
      <MatterConnectSection />
    </MGroupedScreen>
  );
}
