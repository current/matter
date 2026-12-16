import { BlurView } from "expo-blur";
import { StyleSheet, View } from "react-native";

import { useNativeLayoutMetrics } from "../../../../native/native-layout-metrics";
import { GlassLayer } from "../ui/GlassMaterial";
import { MText } from "../ui/MText";
import { useBarInset } from "../../../../components/ui/useBarInset";
import { IOS_NAV_BAR_HEIGHT } from "../../../../lib/layoutMetrics";

export function useSideStatusBar() {
  const edge = useNativeLayoutMetrics()?.verticalBarEdge;
  return edge === "left" || edge === "right";
}

export function RailChatTitle({ children }: { readonly children: string }) {
  if (!children) return null;
  return (
    <View style={styles.title}>
      <GlassLayer radius={18}>
        <MText
          variant="subheadline"
          weight="600"
          numberOfLines={1}
          maxFontSizeMultiplier={1.3}
          style={styles.label}
        >
          {children}
        </MText>
      </GlassLayer>
    </View>
  );
}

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
  title: { maxWidth: 280, flexShrink: 1 },
  label: { paddingHorizontal: 14, paddingVertical: 8 },
  edge: { position: "absolute", top: 0, left: 0, right: 0, overflow: "hidden" },
});
