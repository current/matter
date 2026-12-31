import { resolveEnvironmentMachineKind } from "@t3tools/contracts/server";
import { useWindowDimensions } from "react-native";
import { useGT, useMessages } from "gt-react-native";

import { ENVIRONMENT_MACHINE_SYMBOLS } from "../../../../components/EnvironmentMachineSymbol";
import { useServerConfigs } from "../../../../state/entities";
import { useRemoteConnectionStatus } from "../../../../state/use-remote-environment-registry";
import {
  useMatterNavigation,
  useMatterRootNavigation,
  type SettingsStackParamList,
} from "../navigation/matterRoutes";
import { ChatsPressureNotice } from "../chats/ChatsListParts";
import { useOpenLinkedChat } from "../navigation/useOpenChat";
import { MRow, MSection } from "../ui/MList";
import { SettingsDestinations } from "../settings/SettingsDestinations";
import { MLeading } from "../settings/kit/MSettingsRows";
import { MGroupedScreen } from "../ui/MScreen";
import { MSymbol } from "../ui/MSymbol";
import { useMatterTint, usePageMargins } from "../ui/tokens";
import { MachineTile } from "./MachineTile";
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
  const tint = useMatterTint();
  const margins = usePageMargins();
  const openChat = useOpenLinkedChat();
  const serverConfigs = useServerConfigs();
  return (
    <MGroupedScreen>
      <SettingsDestinations pages={["Browser"]} />
      <MSection
        header={gt`Your Machines`}
        footer={gt`Matter keeps each machine's chats in sync while it's on and reachable.`}
        iconInset
      >
        {connectedEnvironments.map((machine) => {
          const status = machineStatus(machine, m);
          return (
            <MRow
              key={machine.environmentId}
              leading={
                <MachineTile
                  tone={status.tone}
                  symbol={
                    ENVIRONMENT_MACHINE_SYMBOLS[
                      resolveEnvironmentMachineKind(
                        serverConfigs.get(machine.environmentId) ?? null,
                      )
                    ]
                  }
                />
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
              <MSymbol name="plus" size={20} tintColor={tint} />
            </MLeading>
          }
          title={gt`Add Machine…`}
          accessory="none"
          onPress={() => root.navigate("PairMachine")}
        />
      </MSection>
      {/* Under the machines, so it moves none of their rows as it comes and goes. */}
      <ChatsPressureNotice margin={margins.left} onOpenThread={openChat} />
      <MatterConnectSection />
    </MGroupedScreen>
  );
}
