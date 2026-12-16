import { useGT } from "gt-react-native";
import { Pressable, StyleSheet, type ColorValue } from "react-native";

import { COMPOSER_CHIP_TEXT_MAX_SCALE } from "../composer/composerLogic";
import type { ComposerMetrics } from "../composer/useComposerMetrics";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { ORCHESTRATE_SYMBOL } from "./OrchestrateMark";

/**
 * Orchestrate's chip in the composer's row while it is on, in the mode pill's ink. A tap turns it
 * off, as a token field's × removes its token; the + menu turns it back on.
 */
export function OrchestrateChip(props: {
  readonly metrics: ComposerMetrics;
  readonly ink: ColorValue;
  readonly besidePlus: boolean;
  readonly disabled: boolean;
  readonly onTurnOff: () => void;
}) {
  const gt = useGT();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt({
        context: "the composer's Orchestrate chip, read by VoiceOver",
      })`Orchestrate, on`}
      accessibilityHint={gt`Turns Orchestrate off`}
      accessibilityState={{ disabled: props.disabled }}
      disabled={props.disabled}
      onPress={props.onTurnOff}
      style={({ pressed }) => [
        styles.chip,
        props.besidePlus ? styles.besidePlus : null,
        { minHeight: props.metrics.target, opacity: props.disabled ? 0.45 : pressed ? 0.5 : 1 },
      ]}
    >
      <MSymbol
        name={ORCHESTRATE_SYMBOL}
        size={props.metrics.smallGlyph}
        weight="medium"
        tintColor={props.ink}
      />
      <MText
        variant="subheadline"
        weight="500"
        numberOfLines={1}
        maxFontSizeMultiplier={COMPOSER_CHIP_TEXT_MAX_SCALE}
        style={[styles.text, { color: props.ink }]}
      >
        {gt({ context: "composer chip: the chat's agent plans and delegates" })`Orchestrate`}
      </MText>
      <MSymbol
        name="xmark"
        size={Math.round(props.metrics.smallGlyph * 0.7)}
        weight="semibold"
        tintColor={props.ink}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8, minWidth: 0 },
  besidePlus: { paddingLeft: 2 },
  text: { flexShrink: 1 },
});
