import { useAuth } from "@clerk/expo";
import * as Application from "expo-application";
import Constants from "expo-constants";
import { useGT } from "gt-react-native";

import { hasCloudPublicConfig } from "../../../cloud/publicConfig";
import { PullRequestGlyph } from "../../../pull-requests/pullRequestGlyphs";
import { useRemoteConnectionStatus } from "../../../../state/use-remote-environment-registry";
import { setMatterInterface } from "../matterInterfaceStore";
import {
  useMatterNavigation,
  useMatterRootNavigation,
  type SettingsStackParamList,
} from "../navigation/matterRoutes";
import { MRow, MSection } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { MatterColors } from "../ui/tokens";

/** Settings, grouped as the system's own app is. Phase 2 (package D) adds the rest of the classic pages. */
export function SettingsScreen() {
  const gt = useGT();
  const navigation = useMatterNavigation<SettingsStackParamList>();
  const root = useMatterRootNavigation();
  const { connectedEnvironments } = useRemoteConnectionStatus();
  const connected = connectedEnvironments.filter(
    (machine) => machine.connectionState === "connected",
  ).length;
  const version = Constants.expoConfig?.version ?? "0.0.0";
  const build = Application.nativeBuildVersion;
  return (
    <MGroupedScreen>
      {hasCloudPublicConfig() ? (
        <MSection>
          <AccountRow onPress={() => root.navigate("Account")} />
        </MSection>
      ) : null}
      <MSection iconInset>
        <MRow
          icon={{ name: "desktopcomputer", tile: MatterColors.blue }}
          title={gt("Machines")}
          value={
            connectedEnvironments.length === 0
              ? null
              : gt("{connected} of {total}", { connected, total: connectedEnvironments.length })
          }
          onPress={() => navigation.navigate("Machines")}
        />
      </MSection>
      <MSection iconInset>
        <MRow
          icon={{ name: PullRequestGlyph.pullRequest, tile: MatterColors.indigo }}
          title={gt("Pull Requests")}
          onPress={() => navigation.navigate("PullRequests")}
        />
        <MRow
          icon={{ name: "gauge.with.dots.needle.33percent", tile: MatterColors.green }}
          title={gt("Usage")}
          onPress={() => navigation.navigate("Usage")}
        />
      </MSection>
      <MSection
        iconInset
        footer={gt(
          "Notifications, appearance, voice and the rest are in the classic interface for now.",
        )}
      >
        <MRow
          icon={{ name: "slider.horizontal.3", tile: MatterColors.gray }}
          title={gt("All Settings")}
          accessory="none"
          action
          onPress={() => setMatterInterface("classic")}
        />
        <MRow
          icon={{ name: "hammer", tile: MatterColors.gray }}
          title={gt("Developer")}
          onPress={() => navigation.navigate("Developer")}
        />
      </MSection>
      <MSection>
        <MRow title={gt("Version")} value={build ? `${version} (${build})` : version} />
      </MSection>
    </MGroupedScreen>
  );
}

function AccountRow(props: { readonly onPress: () => void }) {
  const gt = useGT();
  const { isSignedIn } = useAuth({ treatPendingAsSignedOut: false });
  return (
    <MRow
      icon={{ name: "person.crop.circle.fill", tile: MatterColors.blue }}
      title={isSignedIn ? gt("Account") : gt("Sign in to {product}", { product: "T3 Connect" })}
      subtitle={
        isSignedIn
          ? gt("Signed in to {product}", { product: "T3 Connect" })
          : gt("Reach your machines from anywhere.")
      }
      onPress={props.onPress}
    />
  );
}
