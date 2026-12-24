import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";

import { MSymbol } from "../ui/MSymbol";
import { MatterColors } from "../ui/tokens";

const SIZE = 16;

/**
 * The mark Settings' and the account's buttons wear while a machine is in trouble, in ink: amber
 * counts what waits on you. VoiceOver hears the sentence from the button it sits on.
 */
export function MachineTroubleBadge(props: { readonly style?: StyleProp<ViewStyle> }) {
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.badge, props.style]}
    >
      <MSymbol name="exclamationmark" size={10} weight="bold" tintColor={MatterColors.background} />
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    width: SIZE,
    height: SIZE,
    borderRadius: SIZE / 2,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: MatterColors.label,
  },
});
