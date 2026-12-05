import { StyleSheet, useColorScheme, View } from "react-native";

import { useBarInset } from "../../../../components/ui/useBarInset";
import { CHAT_GROUND_RGB } from "./chatColors";

/** How far past the bar's bottom edge the transcript takes to fade back in. */
const FADE_BELOW_BAR = 22;
/** The ground stays solid until this far above the bar's bottom edge, under the subtitle. */
const SOLID_ABOVE_BAR = 6;

/**
 * The chat's top scroll edge. The bar's glass alone lets blurred text show through under the
 * title and subtitle, which reads as noise in light mode; this lays the page colour solid behind
 * the title block and fades it out just below the bar, as Messages does. It is static, so
 * scrolling never repaints it.
 */
export function ChatHeaderEdge() {
  const bar = useBarInset();
  const page = useColorScheme() === "dark" ? CHAT_GROUND_RGB.dark : CHAT_GROUND_RGB.light;
  const height = bar + FADE_BELOW_BAR;
  const solid = Math.max(0, (bar - SOLID_ABOVE_BAR) / height) * 100;
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        styles.edge,
        {
          height,
          experimental_backgroundImage: `linear-gradient(to bottom, rgb(${page}) 0%, rgb(${page}) ${solid.toFixed(1)}%, rgba(${page}, 0.85) ${(solid + (100 - solid) * 0.35).toFixed(1)}%, rgba(${page}, 0) 100%)`,
        },
      ]}
    />
  );
}

const styles = StyleSheet.create({
  edge: { position: "absolute", top: 0, left: 0, right: 0 },
});
