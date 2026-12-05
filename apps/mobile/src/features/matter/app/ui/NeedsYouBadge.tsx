import { part, plural, useGT } from "gt-react-native";
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";

import { MatterColors } from "./tokens";

/**
 * UIKit's badge: a white count on a system-red capsule, 18pt at the default text size. It grows
 * a little with Dynamic Type, never enough to cover what it sits on. VoiceOver reads the count
 * from the control it marks (`useNeedsYouText`), not from the badge.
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

/** "3 chats need you", for the label of whatever carries the badge; null when none do. */
export function useNeedsYouText(count: number): string | null {
  const gt = useGT();
  if (count <= 0) return null;
  return gt`${plural(
    { count },
    { one: part`${{ count }} chat needs you`, other: part`${{ count }} chats need you` },
  )}`;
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
    backgroundColor: MatterColors.red,
  },
  count: {
    color: MatterColors.white,
    fontSize: 13,
    lineHeight: 16,
    fontWeight: "500",
    fontVariant: ["tabular-nums"],
    textAlign: "center",
  },
});
