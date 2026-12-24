import { StyleSheet, View } from "react-native";
import Animated, { useAnimatedStyle, type SharedValue } from "react-native-reanimated";

import { MatterSpace } from "../ui/tokens";
import { useChatGround } from "./chatColors";

/** The gap the dock keeps under the chat's last line, so the fade never touches it at rest. */
const REST_FADE = 14;
/** How far up words begin to dissolve while more of the chat lies under the dock. */
const SCROLL_FADE = 28;
/** Scrolled up, the ground reaches this far over the dock, past the pill standing in the line's room. */
const SCROLL_SOLID = 10;
/** Where the jump pill floats over a dock: past the fade, so it never sits across half-gone words. */
export const JUMP_LIFT = SCROLL_SOLID + SCROLL_FADE + 4;
/** The jump pill's place over a dock of its own. By its top: "100%" leaves out the dock's padding. */
export const JUMP_OVER_DOCK = {
  position: "absolute",
  top: -(JUMP_LIFT + MatterSpace.hit),
  alignSelf: "center",
} as const;
/** Taller than any keyboard the dock rides on. */
const UNDER_KEYBOARD = 600;
const FADE_STOPS = [
  [0, 0],
  [0.25, 0.1],
  [0.5, 0.42],
  [0.75, 0.82],
  [1, 1],
] as const;

/**
 * The page's own ground under everything in the dock: the chat dissolves into it over the live row
 * and nothing shows under or beside the card, nor through its glass or the keyboard's.
 */
export function DockGround(props: {
  readonly fromEnd: SharedValue<number>;
  /** Its height from the dock's foot, where panels in the same dock float clear of it. */
  readonly height?: number;
}) {
  const { rgb } = useChatGround();
  const { fromEnd } = props;
  const gradient = `linear-gradient(to bottom, ${FADE_STOPS.map(
    ([at, alpha]) => `rgba(${rgb}, ${alpha}) ${at * 100}%`,
  ).join(", ")})`;
  const scrolled = useAnimatedStyle(() => ({
    opacity: Math.min(1, Math.max(0, fromEnd.get()) / 24),
  }));
  return (
    <View
      pointerEvents="none"
      style={[
        styles.ground,
        props.height === undefined
          ? null
          : { top: undefined, height: props.height + UNDER_KEYBOARD },
      ]}
    >
      <Animated.View
        style={[
          styles.fade,
          {
            top: -SCROLL_SOLID - SCROLL_FADE,
            height: SCROLL_FADE,
            experimental_backgroundImage: gradient,
          },
          scrolled,
        ]}
      />
      <Animated.View
        style={[
          styles.fade,
          { top: -SCROLL_SOLID, height: SCROLL_SOLID, backgroundColor: `rgb(${rgb})` },
          scrolled,
        ]}
      />
      <View
        style={[
          styles.fade,
          { top: -REST_FADE, height: REST_FADE, experimental_backgroundImage: gradient },
        ]}
      />
      <View style={[StyleSheet.absoluteFill, { backgroundColor: `rgb(${rgb})` }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  // Past the dock's own sides too: beside the Duo's bar the chat reaches further than the card.
  ground: { position: "absolute", top: 0, left: -100, right: -100, bottom: -UNDER_KEYBOARD },
  fade: { position: "absolute", left: 0, right: 0 },
});
