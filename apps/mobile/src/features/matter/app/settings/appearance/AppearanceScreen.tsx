import { T, useGT } from "gt-react-native";
import { useWindowDimensions, View } from "react-native";

import { AppText } from "../../../../../components/ui/AppText";
import {
  BASE_FONT_SIZE_STEP,
  MAX_BASE_FONT_SIZE,
  MIN_BASE_FONT_SIZE,
  resolveMarkdownFontSizes,
} from "../../../../../lib/appearancePreferences";
import type { MobileThemeMode } from "../../../../../lib/mobileTheme";
import { useAppearancePreferences } from "../../../../settings/appearance/AppearancePreferencesProvider";
import { useInterfaceFontFamilies } from "../../ui/interfaceFontStore";
import { MRow, MSection } from "../../ui/MList";
import { MGroupedScreen } from "../../ui/MScreen";
import { MText } from "../../ui/MText";
import { MCheckRow, MSegmentedRow, MSliderRow, type MChoice } from "../kit/MSettingsRows";
import { SettingsDestinations, useOpenSettingsPage } from "../SettingsDestinations";
import { FONT_SIZE_SYMBOLS } from "./AppearanceAdvancedScreen";
import { useAppIconName, useMatterAppIcon } from "./AppIconScreen";
import { useInterfaceFontLabel } from "./InterfaceFontScreen";
import { useThemeLabel } from "./ThemeScreen";

/** The Mac's order: colors, type, the app's icon, the sidebar, and one Advanced page for the rest. */
export function AppearanceScreen() {
  return (
    <MGroupedScreen>
      <ColorSchemeSection />
      <TypeSection />
      <AppIconRow />
      <SettingsDestinations pages={["Sidebar", "AppearanceAdvanced"]} />
    </MGroupedScreen>
  );
}

function AppIconRow() {
  const gt = useGT();
  const open = useOpenSettingsPage();
  const { supported, icon } = useMatterAppIcon();
  const name = useAppIconName(icon);
  if (!supported) return null;
  return (
    <MSection>
      <MRow title={gt`App Icon`} value={name} onPress={() => open("AppIcon")} />
    </MSection>
  );
}

function ColorSchemeSection() {
  const gt = useGT();
  const { isReady, themeMode, setThemeMode } = useAppearancePreferences();
  const choices: MChoice<MobileThemeMode>[] = [
    { value: "system", label: gt({ context: "appearance follows the system" })`System` },
    { value: "light", label: gt({ context: "light appearance" })`Light` },
    { value: "dark", label: gt({ context: "dark appearance" })`Dark` },
  ];
  // A segmented control can't grow with accessibility sizes, so it becomes a checklist there.
  const open = useOpenSettingsPage();
  const theme = useThemeLabel();
  const large = useWindowDimensions().fontScale >= 1.6;
  return (
    <MSection header={gt`Color Scheme`}>
      {large ? (
        choices.map((choice) => (
          <MCheckRow
            key={choice.value}
            title={choice.label}
            checked={themeMode === choice.value}
            disabled={!isReady}
            onPress={() => setThemeMode(choice.value)}
          />
        ))
      ) : (
        <MSegmentedRow
          choices={choices}
          selected={themeMode}
          disabled={!isReady}
          onSelect={setThemeMode}
        />
      )}
      <MRow title={gt`Theme`} value={theme} onPress={() => open("Theme")} />
    </MSection>
  );
}

function TypeSection() {
  const gt = useGT();
  const open = useOpenSettingsPage();
  const font = useInterfaceFontLabel();
  const { isReady, appearance, setBaseFontSize } = useAppearancePreferences();
  return (
    <MSection>
      <MRow title={gt`Interface Font`} value={font} onPress={() => open("InterfaceFont")} />
      <TextPreview fontSize={appearance.baseFontSize} />
      <MSliderRow
        title={gt`Text Size`}
        value={appearance.baseFontSize}
        min={MIN_BASE_FONT_SIZE}
        max={MAX_BASE_FONT_SIZE}
        step={BASE_FONT_SIZE_STEP}
        valueLabel={gt`${{ size: appearance.baseFontSize }} pt`}
        {...FONT_SIZE_SYMBOLS}
        disabled={!isReady}
        accessibilityLabel={gt`Text Size`}
        onCommit={setBaseFontSize}
      />
    </MSection>
  );
}

/** The sample sits on the rows' text edge; only its sample line takes the chosen font and size. */
function TextPreview(props: { readonly fontSize: number }) {
  const sizes = resolveMarkdownFontSizes(props.fontSize);
  const fontFamily = useInterfaceFontFamilies().regular;
  return (
    <View style={{ gap: 4, paddingHorizontal: 16, paddingVertical: 12 }}>
      <AppText
        className="text-foreground"
        style={{ fontSize: sizes.m, lineHeight: sizes.bodyLineHeight, fontFamily }}
      >
        <T>The quick brown fox jumps over the lazy dog.</T>
      </AppText>
      <MText variant="footnote" color="secondaryLabel">
        <T>Messages, labels, and headings scale with this size.</T>
      </MText>
    </View>
  );
}
