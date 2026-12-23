import { msg, T, useGT, useMessages, type Msg } from "gt-react-native";
import { useWindowDimensions, View } from "react-native";

import { isDuoDevice } from "../../../../../lib/device-type";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../../../../native/native-glass";
import { useDeviceType } from "../../../../../native/native-layout-metrics";
import { AppText } from "../../../../../components/ui/AppText";
import {
  BASE_FONT_SIZE_STEP,
  CODE_FONT_SIZE_STEP,
  MAX_BASE_FONT_SIZE,
  MAX_CODE_FONT_SIZE,
  MIN_BASE_FONT_SIZE,
  MIN_CODE_FONT_SIZE,
  resolveMarkdownFontSizes,
} from "../../../../../lib/appearancePreferences";
import type { MobileMonoFontId } from "../../../../../lib/fontFamilies";
import {
  MOBILE_THEME_OPTIONS,
  type MobileThemeId,
  type MobileThemeMode,
} from "../../../../../lib/mobileTheme";
import { useAppearancePreferences } from "../../../../settings/appearance/AppearancePreferencesProvider";
import { CodeAppearancePreview } from "../../../../settings/appearance/components/AppearancePreviews";
import {
  setSidebarButtonStyle,
  useSidebarButtonStyle,
} from "../../navigation/sidebarButtonStyleStore";
import { NavigationSettingSection } from "../../navigation/NavigationSettingSection";
import { setGlassStyle, useGlassStyle } from "../../ui/glassStyleStore";
import { useInterfaceFontFamilies } from "../../ui/interfaceFontStore";
import { MSection, MSwitchRow } from "../../ui/MList";
import { MGroupedScreen } from "../../ui/MScreen";
import { MText } from "../../ui/MText";
import { MCheckRow, MMenuRow, MSegmentedRow, MSliderRow, type MChoice } from "../kit/MSettingsRows";
import { AppIconSection } from "./AppIconSection";
import { InterfaceFontSection } from "./InterfaceFontSection";
import { SentBubbleColorSection } from "./SentBubbleColorSection";
import { StreamingTextSection } from "./StreamingTextSection";
import { ThemeSwatch } from "./ThemeSwatch";

const THEME_NAMES: Readonly<Record<string, string | Msg>> = {
  grove: msg({ context: "color theme name" })`Grove`,
  ocean: msg({ context: "color theme name" })`Ocean`,
  ember: msg({ context: "color theme name" })`Ember`,
  iris: msg({ context: "color theme name" })`Iris`,
};

const FONT_SIZE_SYMBOLS = {
  minSymbol: "textformat.size.smaller",
  maxSymbol: "textformat.size.larger",
} as const;

export function AppearanceScreen() {
  return (
    <MGroupedScreen>
      <ColorSchemeSection />
      <AppIconSection />
      <NavigationSettingSection />
      <ChromeStyleSection />
      <ThemeSections />
      <TextSection />
      <InterfaceFontSection />
      <SentBubbleColorSection />
      <CodeSection />
      <StreamingTextSection />
    </MGroupedScreen>
  );
}

function ChromeStyleSection() {
  const gt = useGT();
  const sidebarButton = useSidebarButtonStyle();
  const glassStyle = useGlassStyle();
  const showSidebarButton = isDuoDevice(useDeviceType());
  const showGlassStyle = NATIVE_LIQUID_GLASS_SUPPORTED;
  if (!showSidebarButton && !showGlassStyle) return null;
  return (
    <MSection>
      {showSidebarButton ? (
        <MMenuRow
          title={gt`Sidebar Button Style`}
          selected={sidebarButton.value}
          disabled={!sidebarButton.loaded}
          onSelect={setSidebarButtonStyle}
          choices={[
            { value: "sidebar", label: gt`Sidebar Icon`, icon: "sidebar.left" },
            { value: "morph", label: gt`Animated Menu`, icon: "line.3.horizontal" },
          ]}
        />
      ) : null}
      {showGlassStyle ? (
        <MMenuRow
          title={gt`Liquid Glass Style`}
          selected={glassStyle.value}
          disabled={!glassStyle.loaded}
          onSelect={setGlassStyle}
          choices={[
            {
              value: "custom",
              label: gt({ context: "Liquid Glass style: Matter's custom rimmed look" })`Custom`,
              icon: "circle.inset.filled",
            },
            {
              value: "regular",
              label: gt({ context: "Liquid Glass style: iOS system default glass" })`Regular`,
              icon: "drop",
            },
          ]}
        />
      ) : null}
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
    </MSection>
  );
}

function ThemeSections() {
  const gt = useGT();
  const m = useMessages();
  const {
    isReady,
    themeIds,
    systemColorsAvailable,
    setThemeIdForAppearance,
    setThemeIdForBothAppearances,
  } = useAppearancePreferences();
  const themes = MOBILE_THEME_OPTIONS.filter(
    (theme) => theme.id !== "material-you" || systemColorsAvailable,
  ).map((theme) => {
    const name = THEME_NAMES[theme.id];
    return { id: theme.id, label: name === undefined ? theme.label : m(name) };
  });
  const choices: MChoice<MobileThemeId>[] = themes.map((theme) => ({
    value: theme.id,
    label: theme.label,
  }));
  const usage = (id: MobileThemeId) => {
    const light = themeIds.light === id;
    const dark = themeIds.dark === id;
    if (light && !dark) return gt`Used in light mode`;
    if (dark && !light) return gt`Used in dark mode`;
    return null;
  };
  return (
    <>
      <MSection header={gt`Themes`} iconInset>
        {themes.map((theme) => (
          <MCheckRow
            key={theme.id}
            title={theme.label}
            subtitle={usage(theme.id)}
            leading={<ThemeSwatch themeId={theme.id} />}
            checked={themeIds.light === theme.id && themeIds.dark === theme.id}
            disabled={!isReady}
            onPress={() => setThemeIdForBothAppearances(theme.id)}
          />
        ))}
      </MSection>
      <MSection footer={gt`Choose a different theme for light and dark mode.`}>
        <MMenuRow
          title={gt`Light Mode`}
          choices={choices}
          selected={themeIds.light}
          disabled={!isReady}
          onSelect={(id) => setThemeIdForAppearance("light", id)}
        />
        <MMenuRow
          title={gt`Dark Mode`}
          choices={choices}
          selected={themeIds.dark}
          disabled={!isReady}
          onSelect={(id) => setThemeIdForAppearance("dark", id)}
        />
      </MSection>
    </>
  );
}

function TextSection() {
  const gt = useGT();
  const {
    isReady,
    appearance,
    setBaseFontSize,
    monoFontId,
    setMonoFontId,
    mathRenderingEnabled,
    setMathRenderingEnabled,
  } = useAppearancePreferences();
  const monoFonts: MChoice<MobileMonoFontId>[] = [
    {
      value: "system",
      label: gt({ context: "font choice: the device's own system font" })`System`,
      description: "SF Mono",
    },
    {
      value: "meslo",
      label: gt({ context: "font choice: the MesloLGS NF typeface name" })`MesloLGS NF`,
      description: gt({
        context: "font choice detail: the font has terminal prompt icons",
      })`Includes Nerd Font symbols`,
    },
  ];
  return (
    <MSection
      header={gt({ context: "settings section for text size" })`Text`}
      footer={gt`The monospace font sets code and diffs.`}
    >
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
      <MMenuRow
        title={gt({
          context: "settings row for the typeface of code, diffs, and the terminal",
        })`Monospace Font`}
        choices={monoFonts}
        selected={monoFontId}
        disabled={!isReady}
        onSelect={setMonoFontId}
      />
      <MSwitchRow
        title={gt`Render Math`}
        value={mathRenderingEnabled}
        disabled={!isReady}
        onValueChange={setMathRenderingEnabled}
      />
    </MSection>
  );
}

function CodeSection() {
  const gt = useGT();
  const { isReady, appearance, setCodeFontSize, setCodeWordBreak } = useAppearancePreferences();
  const custom = appearance.isCodeFontSizeCustom;
  return (
    <MSection
      header={gt`Code & Diffs`}
      footer={gt`Word break wraps long lines instead of scrolling them sideways.`}
    >
      <CodeAppearancePreview
        fontSize={appearance.codeFontSize}
        wordBreak={appearance.codeWordBreak}
      />
      <MSwitchRow
        title={gt`Custom Font Size`}
        value={custom}
        disabled={!isReady}
        onValueChange={(enabled) => setCodeFontSize(enabled ? appearance.codeFontSize : null)}
      />
      {custom ? (
        <MSliderRow
          title={gt`Font Size`}
          value={appearance.codeFontSize}
          min={MIN_CODE_FONT_SIZE}
          max={MAX_CODE_FONT_SIZE}
          step={CODE_FONT_SIZE_STEP}
          valueLabel={gt`${{ size: appearance.codeFontSize }} pt`}
          {...FONT_SIZE_SYMBOLS}
          disabled={!isReady}
          accessibilityLabel={gt`Code font size`}
          onCommit={setCodeFontSize}
        />
      ) : null}
      <MSwitchRow
        title={gt`Word Break`}
        value={appearance.codeWordBreak}
        disabled={!isReady}
        onValueChange={setCodeWordBreak}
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
