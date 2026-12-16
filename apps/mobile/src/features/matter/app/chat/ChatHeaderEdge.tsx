import { StyleSheet, View } from "react-native";

import { useBarInset } from "../../../../components/ui/useBarInset";
import { IOS_NAV_BAR_HEIGHT } from "../../../../lib/layoutMetrics";
import { useChatGround } from "./chatColors";

/** How far past the bar's bottom edge the transcript takes to fade back in. */
export const FADE_BELOW_BAR = 40;
/** The ground stays solid until this far above the bar's bottom edge, under the subtitle. */
const SOLID_ABOVE_BAR = 6;
/** Stops along the fade, eased at both ends so a card or image comes back gradually, not at a line. */
const FADE_STEPS = 8;

/**
 * The chat's top scroll edge. The bar's glass alone lets blurred text show through under the
 * title and subtitle, which reads as noise in light mode; this lays the page colour solid behind
 * the title block and fades it out just below the bar, as Messages does. It is static, so
 * scrolling never repaints it.
 */
export function ChatHeaderEdge(props: {
  /** Under a bot's glass title capsule: only the status bar's strip, so messages pass crisp. */
  readonly statusOnly?: boolean;
}) {
  const bar = useBarInset();
  const page = useChatGround().rgb;
  const statusBar = Math.max(0, bar - IOS_NAV_BAR_HEIGHT);
  const height = props.statusOnly ? statusBar : bar + FADE_BELOW_BAR;
  const solid = props.statusOnly ? 0 : Math.max(0, (bar - SOLID_ABOVE_BAR) / height) * 100;
  if (height <= 0) return null;
  const fade = Array.from({ length: FADE_STEPS + 1 }, (_, step) => {
    const t = step / FADE_STEPS;
    const alpha = 1 - t * t * (3 - 2 * t);
    return `rgba(${page}, ${alpha.toFixed(3)}) ${(solid + (100 - solid) * t).toFixed(1)}%`;
  });
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        styles.edge,
        {
          height,
          experimental_backgroundImage: `linear-gradient(to bottom, rgb(${page}) 0%, ${fade.join(", ")})`,
        },
      ]}
    />
  );
}

const styles = StyleSheet.create({
  edge: { position: "absolute", top: 0, left: 0, right: 0 },
});
