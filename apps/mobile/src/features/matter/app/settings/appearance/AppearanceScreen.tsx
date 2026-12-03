import type { ToolCallVisibility } from "@t3tools/contracts/settings";
import { msg, T, useGT, useMessages } from "gt-react-native";
import { useWindowDimensions, View } from "react-native";

import { AppText } from "../../../../../components/ui/AppText";
import {
  BASE_FONT_SIZE_STEP,
  CODE_FONT_SIZE_STEP,
  MAX_BASE_FONT_SIZE,
  MAX_CODE_FONT_SIZE,
  MAX_TERMINAL_FONT_SIZE,
  MIN_BASE_FONT_SIZE,
  MIN_CODE_FONT_SIZE,
  MIN_TERMINAL_FONT_SIZE,
  resolveMarkdownFontSizes,
  TERMINAL_FONT_SIZE_STEP,
} from "../../../../../lib/appearancePreferences";
import type { MobileFontId, MobileMonoFontId } from "../../../../../lib/fontFamilies";
import {
  MOBILE_THEME_OPTIONS,
  type MobileThemeId,
  type MobileThemeMode,
} from "../../../../../lib/mobileTheme";
import { useAppearancePreferences } from "../../../../settings/appearance/AppearancePreferencesProvider";
import {
  CodeAppearancePreview,
  TerminalAppearancePreview,
} from "../../../../settings/appearance/components/AppearancePreviews";
import { NavigationSettingSection } from "../../navigation/NavigationSettingSection";
import { MSection, MSwitchRow } from "../../ui/MList";
import { MGroupedScreen } from "../../ui/MScreen";
import { MText } from "../../ui/MText";
import { MCheckRow, MMenuRow, MSegmentedRow, MSliderRow, type MChoice } from "../kit/MSettingsRows";
import { StreamingTextSection } from "./StreamingTextSection";
import { ThemeSwatch } from "./ThemeSwatch";
import { useDevicePreferences } from "./useDevicePreferences";

const THEME_NAMES: Readonly<Record<string, string>> = {
  grove: msg("Grove", { $context: "color theme name" }),
  ocean: msg("Ocean", { $context: "color theme name" }),
  ember: msg("Ember", { $context: "color theme name" }),
  iris: msg("Iris", { $context: "color theme name" }),
};

const FONT_SIZE_SYMBOLS = {
  minSymbol: "textformat.size.smaller",
  maxSymbol: "textformat.size.larger",
} as const;

export function AppearanceScreen() {
  return (
    <MGroupedScreen>
      <ColorSchemeSection />
      <NavigationSettingSection />
      <ThemeSections />
      <TextSection />
      <TerminalSection />
      <CodeSection />
      <ToolCallsSection />
      <StreamingTextSection />
    </MGroupedScreen>
  );
}

function ColorSchemeSection() {
  const gt = useGT();
  const { isReady, themeMode, setThemeMode } = useAppearancePreferences();
  const choices: MChoice<MobileThemeMode>[] = [
    { value: "system", label: gt("System", { $context: "appearance follows the system" }) },
    { value: "light", label: gt("Light", { $context: "light appearance" }) },
    { value: "dark", label: gt("Dark", { $context: "dark appearance" }) },
  ];
  // A segmented control can't grow with accessibility sizes, so it becomes a checklist there.
  const large = useWindowDimensions().fontScale >= 1.6;
  return (
    <MSection header={gt("Color Scheme")}>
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
    if (light && !dark) return gt("Used in light mode");
    if (dark && !light) return gt("Used in dark mode");
    return null;
  };
  return (
    <>
      <MSection header={gt("Themes")} iconInset>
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
      <MSection footer={gt("Choose a different theme for light and dark mode.")}>
        <MMenuRow
          title={gt("Light Mode")}
          choices={choices}
          selected={themeIds.light}
          disabled={!isReady}
          onSelect={(id) => setThemeIdForAppearance("light", id)}
        />
        <MMenuRow
          title={gt("Dark Mode")}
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
    fontId,
    setFontId,
    monoFontId,
    setMonoFontId,
    mathRenderingEnabled,
    setMathRenderingEnabled,
  } = useAppearancePreferences();
  const fonts: MChoice<MobileFontId>[] = [
    {
      value: "system",
      label: gt("System", { $context: "font choice: the device's own system font" }),
      description: "SF Pro",
    },
    {
      value: "dm-sans",
      label: gt("DM Sans", { $context: "font choice: the DM Sans typeface name" }),
    },
  ];
  const monoFonts: MChoice<MobileMonoFontId>[] = [
    {
      value: "system",
      label: gt("System", { $context: "font choice: the device's own system font" }),
      description: "SF Mono",
    },
    {
      value: "meslo",
      label: gt("MesloLGS NF", { $context: "font choice: the MesloLGS NF typeface name" }),
      description: gt("Includes Nerd Font symbols", {
        $context: "font choice detail: the font has terminal prompt icons",
      }),
    },
  ];
  return (
    <MSection
      header={gt("Text", { $context: "settings section for text size" })}
      footer={gt("The monospace font sets code, diffs, and the terminal.")}
    >
      <TextPreview fontSize={appearance.baseFontSize} />
      <MSliderRow
        title={gt("Text Size")}
        value={appearance.baseFontSize}
        min={MIN_BASE_FONT_SIZE}
        max={MAX_BASE_FONT_SIZE}
        step={BASE_FONT_SIZE_STEP}
        valueLabel={gt("{size} pt", { size: appearance.baseFontSize })}
        {...FONT_SIZE_SYMBOLS}
        disabled={!isReady}
        accessibilityLabel={gt("Text Size")}
        onCommit={setBaseFontSize}
      />
      <MMenuRow
        title={gt("Font", { $context: "settings row for the app typeface" })}
        choices={fonts}
        selected={fontId}
        disabled={!isReady}
        onSelect={setFontId}
      />
      <MMenuRow
        title={gt("Monospace Font", {
          $context: "settings row for the typeface of code, diffs, and the terminal",
        })}
        choices={monoFonts}
        selected={monoFontId}
        disabled={!isReady}
        onSelect={setMonoFontId}
      />
      <MSwitchRow
        title={gt("Render Math")}
        value={mathRenderingEnabled}
        disabled={!isReady}
        onValueChange={setMathRenderingEnabled}
      />
    </MSection>
  );
}

function TerminalSection() {
  const gt = useGT();
  const { isReady, appearance, setTerminalFontSize } = useAppearancePreferences();
  const custom = appearance.isTerminalFontSizeCustom;
  return (
    <MSection header={gt("Terminal", { $context: "settings section for the terminal" })}>
      <TerminalAppearancePreview fontSize={appearance.terminalFontSize} />
      <MSwitchRow
        title={gt("Custom Font Size")}
        value={custom}
        disabled={!isReady}
        onValueChange={(enabled) =>
          setTerminalFontSize(enabled ? appearance.terminalFontSize : null)
        }
      />
      {custom ? (
        <MSliderRow
          title={gt("Font Size")}
          value={appearance.terminalFontSize}
          min={MIN_TERMINAL_FONT_SIZE}
          max={MAX_TERMINAL_FONT_SIZE}
          step={TERMINAL_FONT_SIZE_STEP}
          valueLabel={gt("{size} pt", { size: appearance.terminalFontSize.toFixed(1) })}
          {...FONT_SIZE_SYMBOLS}
          disabled={!isReady}
          accessibilityLabel={gt("Terminal font size")}
          onCommit={setTerminalFontSize}
        />
      ) : null}
    </MSection>
  );
}

function CodeSection() {
  const gt = useGT();
  const { isReady, appearance, setCodeFontSize, setCodeWordBreak } = useAppearancePreferences();
  const custom = appearance.isCodeFontSizeCustom;
  return (
    <MSection
      header={gt("Code & Diffs")}
      footer={gt("Word break wraps long lines instead of scrolling them sideways.")}
    >
      <CodeAppearancePreview
        fontSize={appearance.codeFontSize}
        wordBreak={appearance.codeWordBreak}
      />
      <MSwitchRow
        title={gt("Custom Font Size")}
        value={custom}
        disabled={!isReady}
        onValueChange={(enabled) => setCodeFontSize(enabled ? appearance.codeFontSize : null)}
      />
      {custom ? (
        <MSliderRow
          title={gt("Font Size")}
          value={appearance.codeFontSize}
          min={MIN_CODE_FONT_SIZE}
          max={MAX_CODE_FONT_SIZE}
          step={CODE_FONT_SIZE_STEP}
          valueLabel={gt("{size} pt", { size: appearance.codeFontSize })}
          {...FONT_SIZE_SYMBOLS}
          disabled={!isReady}
          accessibilityLabel={gt("Code font size")}
          onCommit={setCodeFontSize}
        />
      ) : null}
      <MSwitchRow
        title={gt("Word Break")}
        value={appearance.codeWordBreak}
        disabled={!isReady}
        onValueChange={setCodeWordBreak}
      />
    </MSection>
  );
}

function ToolCallsSection() {
  const gt = useGT();
  const { preferences, ready, save } = useDevicePreferences();
  const selected = preferences === null ? null : (preferences.toolCallVisibility ?? "showAll");
  const options: { readonly value: ToolCallVisibility; readonly label: string }[] = [
    { value: "showAll", label: gt("Show All") },
    { value: "hideSuccessful", label: gt("Hide Successful") },
    { value: "hideAll", label: gt("Hide All") },
    { value: "zen", label: gt("Zen", { $context: "tool call visibility: only final answers" }) },
  ];
  return (
    <MSection
      header={gt("Tool Calls in Chat")}
      footer={gt(
        "Hide the commands, edits, and searches agents run. Hide successful keeps failures. Zen shows only final answers. Approvals, questions, and errors always show.",
      )}
    >
      {options.map((option) => (
        <MCheckRow
          key={option.value}
          title={option.label}
          checked={selected === option.value}
          disabled={!ready}
          onPress={() => save({ toolCallVisibility: option.value })}
        />
      ))}
    </MSection>
  );
}

/** The sample sits on the rows' text edge; only its sample line takes the chosen font and size. */
function TextPreview(props: { readonly fontSize: number }) {
  const sizes = resolveMarkdownFontSizes(props.fontSize);
  return (
    <View style={{ gap: 4, paddingHorizontal: 16, paddingVertical: 12 }}>
      <AppText
        className="text-foreground"
        style={{ fontSize: sizes.m, lineHeight: sizes.bodyLineHeight }}
      >
        <T>The quick brown fox jumps over the lazy dog.</T>
      </AppText>
      <MText variant="footnote" color="secondaryLabel">
        <T>Messages, labels, and headings scale with this size.</T>
      </MText>
    </View>
  );
}
