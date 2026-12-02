import { View } from "react-native";

const ROTATE_TO_TWELVE = { transform: [{ rotate: "45deg" }] } as const;

/**
 * Desktop's stalled glyph: the working spinner held still, a quarter arc from twelve to three on
 * a faint ring. It never animates, so a quiet row costs no frames.
 */
export function MatterStillArc() {
  return (
    <View
      className="size-[10px]"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <View className="absolute inset-0 rounded-full border-[1.5px] border-warning-foreground opacity-25" />
      <View
        className="absolute inset-0 rounded-full border-[1.5px] border-transparent border-t-warning-foreground"
        style={ROTATE_TO_TWELVE}
      />
    </View>
  );
}
