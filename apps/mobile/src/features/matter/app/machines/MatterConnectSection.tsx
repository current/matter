import { useAuth } from "@clerk/expo";
import { useGT } from "gt-react-native";

import { hasCloudPublicConfig } from "../../../cloud/publicConfig";
import { useConnectionController } from "../../../connection/useConnectionController";
import { useMatterRootNavigation } from "../navigation/matterRoutes";
import { successHaptic } from "../ui/haptics";
import { MRow, MSection } from "../ui/MList";
import { MLeading } from "../settings/kit/MSettingsRows";
import { MStatusDot } from "../ui/MStatusDot";
import { MatterColors } from "../ui/tokens";

/** Matter Connect: machines reachable through the managed relay, with no network setup. */
export function MatterConnectSection() {
  // Without cloud config there is no ClerkProvider, so `useAuth` would throw.
  return hasCloudPublicConfig() ? <ConfiguredMatterConnectSection /> : null;
}

function ConfiguredMatterConnectSection() {
  const gt = useGT();
  const { isLoaded, isSignedIn } = useAuth({ treatPendingAsSignedOut: false });
  const navigation = useMatterRootNavigation();
  const controller = useConnectionController();
  const header = gt("Or Use the Managed Relay");
  if (!isSignedIn) {
    return (
      <MSection header={header}>
        <MRow
          icon={{ name: "person.crop.circle.fill", tile: MatterColors.blue }}
          title={gt("Sign in to {product}", { product: "T3 Connect" })}
          subtitle={gt("Reach your machines from anywhere, no network setup.")}
          disabled={!isLoaded}
          onPress={() => navigation.navigate("Account")}
        />
      </MSection>
    );
  }
  const available = controller.availableRelayEnvironments;
  return (
    <MSection
      header={header}
      footer={
        available.length === 0 ? gt("Machines signed in to your account show up here.") : undefined
      }
      iconInset
    >
      {available.map((entry) => (
        <MRow
          key={entry.environment.environmentId}
          leading={
            <MLeading>
              <MStatusDot tone={entry.availability === "online" ? "running" : "offline"} />
            </MLeading>
          }
          title={entry.environment.label}
          subtitle={
            entry.availability === "online"
              ? gt("Online")
              : entry.availability === "checking"
                ? gt("Checking…")
                : (entry.error ?? gt("Offline"))
          }
          accessory="none"
          value={gt("Add")}
          onPress={() => {
            void controller.connectRelayEnvironment(entry.environment);
            successHaptic();
          }}
        />
      ))}
    </MSection>
  );
}
