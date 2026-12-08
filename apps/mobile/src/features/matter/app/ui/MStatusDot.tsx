import { View } from "react-native";

import { MatterColors, useMatterGlyphScale } from "./tokens";

export type MatterStatusTone = "running" | "needs" | "failed" | "unread" | "offline";

const TONE_COLOR = {
  running: MatterColors.green,
  needs: MatterColors.orange,
  failed: MatterColors.red,
  unread: MatterColors.blue,
  offline: MatterColors.secondaryLabel,
} as const;

/**
 * An 8pt status light that grows with Dynamic Type beside its text. It never carries meaning
 * alone: its row says the state in words.
 */
export function MStatusDot(props: { readonly tone: MatterStatusTone; readonly size?: number }) {
  const size = (props.size ?? 8) * useMatterGlyphScale();
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no"
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: TONE_COLOR[props.tone],
      }}
    />
  );
}
