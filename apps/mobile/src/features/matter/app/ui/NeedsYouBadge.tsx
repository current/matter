import { useGT } from "gt-react-native";
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";

import { MatterColors } from "./tokens";

/**
 * The Mac's count of what waits on you, in UIKit's badge shape: 18pt at the default text size, on
 * amber, since red means something failed. It grows a little with Dynamic Type, never enough to
 * cover what it sits on. VoiceOver reads the count from the control it marks (`useNeedsYouText`),
 * not from the badge.
 */
export function NeedsYouBadge(props: {
  readonly count: number;
  readonly style?: StyleProp<ViewStyle>;
}) {
  if (props.count <= 0) return null;
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.badge, props.style]}
    >
      <Text maxFontSizeMultiplier={1.35} style={styles.count}>
        {props.count > 99 ? "99+" : String(props.count)}
      </Text>
    </View>
  );
}

/** "3 waiting on you" (chats and bots' cards), for the label of whatever carries the badge; null when none do. */
export function useNeedsYouText(count: number): string | null {
  const gt = useGT();
  if (count <= 0) return null;
  return gt`${{ count }} waiting on you`;
}

const styles = StyleSheet.create({
  badge: {
    minWidth: 18,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 999,
    borderCurve: "continuous",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: MatterColors.needsFill,
  },
  count: {
    color: MatterColors.needsFillInk,
    fontSize: 13,
    lineHeight: 16,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
    textAlign: "center",
  },
});
