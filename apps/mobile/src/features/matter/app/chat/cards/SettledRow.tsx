import type { SFSymbol } from "expo-symbols";
import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { CHAT_ACTIVITY } from "../chatSpacing";
import { ChatFoldBody } from "../ChatMotionHeight";
import { DisclosureChevron } from "../DisclosureChevron";
import { selectionHaptic } from "../../ui/haptics";
import { MSymbol } from "../../ui/MSymbol";
import { MText } from "../../ui/MText";
import {
  MatterColors,
  useAccessibilityTextSize,
  useMatterGlyphScale,
  type MatterColorName,
} from "../../ui/tokens";
import { WORK_GLYPH_WEIGHT } from "./workGlyph";
import { useWorkLane } from "./workLane";

const TONES = {
  green: MatterColors.green,
  red: MatterColors.red,
  orange: MatterColors.orange,
  secondary: MatterColors.secondaryLabel,
} as const;

/**
 * One quiet line between messages: its glyph, its words, then a time or a state right after them,
 * as the Mac's rows run. A tap opens the whole of it (or `children`) under the line, or goes
 * where `onPress` leads.
 */
export function SettledRow(props: {
  readonly symbol?: SFSymbol;
  /** Stands in the glyph's place, such as an agent's own mark. */
  readonly lead?: ReactNode;
  readonly tone?: keyof typeof TONES;
  readonly label: string;
  readonly detail?: string | null;
  readonly state?: { readonly text: string; readonly color?: MatterColorName } | null;
  readonly children?: ReactNode;
  readonly disclosure?: boolean;
  /** Whether `onPress` folds something under this row; without it `onPress` opens a page. */
  readonly expanded?: boolean;
  readonly onPress?: (() => void) | undefined;
  readonly accessibilityLabel?: string;
  readonly accessibilityHint?: string | undefined;
}) {
  const { onPress, state } = props;
  const [shown, setShown] = useState(false);
  const { glyph, lane, gap } = useWorkLane();
  const scale = useMatterGlyphScale();
  const large = useAccessibilityTextSize();
  const inPlace = onPress === undefined && (props.children !== undefined || Boolean(props.detail));
  const folds = inPlace || props.expanded !== undefined;
  const open = props.expanded ?? shown;
  return (
    <View>
      <Pressable
        accessibilityRole={inPlace || onPress ? "button" : undefined}
        accessibilityState={folds ? { expanded: open } : undefined}
        accessibilityLabel={
          props.accessibilityLabel ??
          [props.label, props.detail, state?.text].filter(Boolean).join(", ")
        }
        accessibilityHint={props.accessibilityHint}
        disabled={!inPlace && !onPress}
        hitSlop={CHAT_ACTIVITY.slop}
        onPress={() => {
          selectionHaptic();
          if (onPress) onPress();
          else setShown((value) => !value);
        }}
        style={({ pressed }) => [styles.row, { gap, opacity: pressed ? 0.55 : 1 }]}
      >
        {props.lead ??
          (props.symbol === undefined ? null : (
            <View style={[styles.glyph, { width: lane }]}>
              <MSymbol
                name={props.symbol}
                size={glyph}
                weight={WORK_GLYPH_WEIGHT}
                tintColor={TONES[props.tone ?? "secondary"]}
              />
            </View>
          ))}
        <MText
          variant="rowDetail"
          numberOfLines={(inPlace && open) || props.disclosure ? undefined : large ? 3 : 1}
          style={styles.text}
        >
          <MText variant="rowDetail" weight="500">
            {props.label}
          </MText>
          {props.detail && !(inPlace && open) ? `  ${props.detail}` : null}
        </MText>
        {state ? (
          <MText variant="rowTime" color={state.color ?? "secondaryLabel"} style={styles.state}>
            {state.text}
          </MText>
        ) : null}
        {folds && (props.disclosure || props.expanded !== undefined) ? (
          <DisclosureChevron open={open} />
        ) : onPress ? (
          <MSymbol
            name="chevron.right"
            size={12 * Math.min(scale, 1.5)}
            weight="semibold"
            color="tertiaryLabel"
          />
        ) : null}
      </Pressable>
      {inPlace ? (
        <ChatFoldBody open={open}>
          <View style={[styles.body, { paddingLeft: lane + gap }]}>
            {props.children ??
              (props.detail ? (
                <MText variant="footnote" color="secondaryLabel" selectable>
                  {props.detail}
                </MText>
              ) : null)}
          </View>
        </ChatFoldBody>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: CHAT_ACTIVITY.height,
    paddingVertical: CHAT_ACTIVITY.pad,
  },
  glyph: { alignItems: "center" },
  text: { flexShrink: 1 },
  state: { flexShrink: 0 },
  body: { paddingBottom: 6, gap: 6 },
});
