import { useGT } from "gt-react-native";

import {
  CODE_FONT_SIZE_STEP,
  MAX_CODE_FONT_SIZE,
  MIN_CODE_FONT_SIZE,
} from "../../../../../lib/appearancePreferences";
import type { MobileMonoFontId } from "../../../../../lib/fontFamilies";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../../../../native/native-glass";
import { useAppearancePreferences } from "../../../../settings/appearance/AppearancePreferencesProvider";
import { CodeAppearancePreview } from "../../../../settings/appearance/components/AppearancePreviews";
import { setGlassStyle, useGlassStyle } from "../../ui/glassStyleStore";
import { MSection, MSwitchRow } from "../../ui/MList";
import { MGroupedScreen } from "../../ui/MScreen";
import { MMenuRow, MSliderRow, type MChoice } from "../kit/MSettingsRows";
import { SentBubbleColorSection } from "./SentBubbleColorSection";
import { StreamingTextSection } from "./StreamingTextSection";

export const FONT_SIZE_SYMBOLS = {
  minSymbol: "textformat.size.smaller",
  maxSymbol: "textformat.size.larger",
} as const;

/** What the Mac keeps in Appearance's Advanced fold, less what a phone has no use for. */
export function AppearanceAdvancedScreen() {
  return (
    <MGroupedScreen>
      <GlassSection />
      <CodeSection />
      <StreamingTextSection />
      <SentBubbleColorSection />
    </MGroupedScreen>
  );
}

function GlassSection() {
  const gt = useGT();
  const style = useGlassStyle();
  if (!NATIVE_LIQUID_GLASS_SUPPORTED) return null;
  return (
    <MSection>
      <MMenuRow
        title={gt`Glass Style`}
        selected={style.value}
        disabled={!style.loaded}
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
    </MSection>
  );
}

function CodeSection() {
  const gt = useGT();
  const {
    isReady,
    appearance,
    setCodeFontSize,
    setCodeWordBreak,
    monoFontId,
    setMonoFontId,
    mathRenderingEnabled,
    setMathRenderingEnabled,
  } = useAppearancePreferences();
  const custom = appearance.isCodeFontSizeCustom;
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
      header={gt`Code & Diffs`}
      footer={gt`Word wrap folds long lines instead of scrolling them sideways.`}
    >
      <CodeAppearancePreview
        fontSize={appearance.codeFontSize}
        wordBreak={appearance.codeWordBreak}
      />
      <MMenuRow
        title={gt({
          context: "settings row for the typeface of code, diffs, and the terminal",
        })`Code Font`}
        choices={monoFonts}
        selected={monoFontId}
        disabled={!isReady}
        onSelect={setMonoFontId}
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
        title={gt`Word Wrap`}
        value={appearance.codeWordBreak}
        disabled={!isReady}
        onValueChange={setCodeWordBreak}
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
