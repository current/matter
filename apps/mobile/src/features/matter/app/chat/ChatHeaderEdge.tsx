import { BlurView } from "expo-blur";
import { StyleSheet } from "react-native";

import { useBarInset } from "../../../../components/ui/useBarInset";
import { IOS_NAV_BAR_HEIGHT } from "../../../../lib/layoutMetrics";

/** Keep contrast behind the title and clock without washing out the next line of text. */
export function ChatHeaderEdge(props: { readonly statusOnly?: boolean }) {
  const bar = useBarInset();
  const height = props.statusOnly ? bar - IOS_NAV_BAR_HEIGHT : bar;
  if (height <= 0) return null;
  return (
    <BlurView
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      tint="systemThinMaterial"
      style={[styles.edge, { height }]}
    />
  );
}

const styles = StyleSheet.create({
  edge: { position: "absolute", top: 0, left: 0, right: 0, overflow: "hidden" },
});
