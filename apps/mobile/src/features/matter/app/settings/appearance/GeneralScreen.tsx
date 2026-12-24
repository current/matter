import * as Application from "expo-application";
import Constants from "expo-constants";
import { useGT } from "gt-react-native";
import { Image, StyleSheet } from "react-native";

import { MRow, MSection } from "../../ui/MList";
import { MGroupedScreen } from "../../ui/MScreen";
import { useMatterGlyphScale } from "../../ui/tokens";
import { SettingsDestination, useOpenSettingsPage } from "../SettingsDestinations";
import { useMatterAppIcon } from "./AppIconScreen";
import { useLanguageLabel } from "./LanguageScreen";

export function GeneralScreen() {
  const gt = useGT();
  const open = useOpenSettingsPage();
  const languageLabel = useLanguageLabel();
  return (
    <MGroupedScreen>
      <MSection iconInset>
        <AboutRow onPress={() => open("About")} />
        <SettingsDestination page="Notifications" />
        <SettingsDestination page="Voice" />
      </MSection>
      <MSection header={gt`Language and Time`}>
        <MRow title={gt`Language`} value={languageLabel} onPress={() => open("Language")} />
      </MSection>
    </MGroupedScreen>
  );
}

/** The app itself leads General, as on the Mac: its icon, name and version open About. */
function AboutRow(props: { readonly onPress: () => void }) {
  const gt = useGT();
  const scale = useMatterGlyphScale();
  const { image } = useMatterAppIcon();
  const version = Constants.expoConfig?.version ?? "0.0.0";
  const build = Application.nativeBuildVersion;
  const size = 44 * scale;
  return (
    <MRow
      leading={
        <Image
          source={image}
          accessibilityIgnoresInvertColors
          accessibilityElementsHidden
          style={[styles.icon, { width: size, height: size, borderRadius: size * 0.225 }]}
        />
      }
      title="Matter"
      subtitle={build ? `${version} (${build})` : version}
      value={gt`About`}
      onPress={props.onPress}
    />
  );
}

const styles = StyleSheet.create({ icon: { borderCurve: "continuous" } });
