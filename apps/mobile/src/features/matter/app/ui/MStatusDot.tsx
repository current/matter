import { View } from "react-native";

import { MATTER_STATE_COLOR } from "./MStateMark";
import { MatterColors, useMatterGlyphScale } from "./tokens";

export type MatterStatusTone = "running" | "needs" | "failed" | "unread" | "offline";

const TONE_COLOR = { ...MATTER_STATE_COLOR, offline: MatterColors.secondaryLabel } as const;

/**
 * The 8pt light of something that is up or down: a machine, a link, a sign-in. A chat or a bot
 * takes `MStateMark`. It grows with Dynamic Type beside its text and never carries meaning alone:
 * its row says the state in words.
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
