import type { SFSymbol } from "expo-symbols";
import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { ChatFoldBody } from "../ChatMotionHeight";
import { selectionHaptic } from "../../ui/haptics";
import { MSymbol } from "../../ui/MSymbol";
import { MText } from "../../ui/MText";
import { MatterColors, useAccessibilityTextSize } from "../../ui/tokens";
import { WORK_GLYPH_WEIGHT } from "./workGlyph";
import { useWorkLane } from "./workLane";

const TONES = {
  green: MatterColors.green,
  red: MatterColors.red,
  orange: MatterColors.orange,
  secondary: MatterColors.secondaryLabel,
} as const;

/**
 * A request that's done, reduced to one quiet line in the work log's look: its glyph, how it
 * ended, and what it was. A tap opens the whole of it (or `children`) under the line.
 */
export function SettledRow(props: {
  readonly symbol: SFSymbol;
  readonly tone: keyof typeof TONES;
  readonly label: string;
  readonly detail?: string | null;
  readonly children?: ReactNode;
  readonly disclosure?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { glyph, lane, gap } = useWorkLane();
  const large = useAccessibilityTextSize();
  const opens = props.children !== undefined || Boolean(props.detail);
  return (
    <View>
      <Pressable
        accessibilityRole={opens ? "button" : undefined}
        accessibilityState={opens ? { expanded: open } : undefined}
        accessibilityLabel={props.detail ? `${props.label}, ${props.detail}` : props.label}
        disabled={!opens}
        hitSlop={{ top: 6, bottom: 6 }}
        onPress={() => {
          selectionHaptic();
          setOpen((value) => !value);
        }}
        style={({ pressed }) => [styles.row, { gap, opacity: pressed ? 0.55 : 1 }]}
      >
        <View style={[styles.glyph, { width: lane }]}>
          <MSymbol
            name={props.symbol}
            size={glyph}
            weight={WORK_GLYPH_WEIGHT}
            tintColor={TONES[props.tone]}
          />
        </View>
        <MText
          variant="footnote"
          color="secondaryLabel"
          numberOfLines={open || props.disclosure ? undefined : large ? 3 : 1}
          style={styles.text}
        >
          <MText variant="footnote" weight="600" color="secondaryLabel">
            {props.label}
          </MText>
          {props.detail && !open ? `  ${props.detail}` : null}
        </MText>
        {props.disclosure && opens ? (
          <MSymbol
            name={open ? "chevron.down" : "chevron.right"}
            size={glyph * 0.7}
            weight="semibold"
            color="tertiaryLabel"
          />
        ) : null}
      </Pressable>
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
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", minHeight: 32 },
  glyph: { alignItems: "center" },
  text: { flexShrink: 1 },
  body: { paddingBottom: 6, gap: 6 },
});
