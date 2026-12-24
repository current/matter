import { StyleSheet, View } from "react-native";
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useDerivedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import { MatterSpace } from "../ui/tokens";
import { useChatGround } from "./chatColors";

/** The gap the dock keeps under the chat's last line, so the fade never touches it at rest. */
const REST_FADE = 14;
/** How far up words begin to dissolve while the jump pill says more of the chat lies below. */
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
const GLIDE = { duration: 200, reduceMotion: ReduceMotion.Never } as const;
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
 * and nothing shows under or beside the card, nor through its glass or the keyboard's. Where nothing
 * stands over the card the chat keeps that room, so a reply that ends a little below the page's end
 * is still whole.
 */
export function DockGround(props: {
  /** The jump pill is up: more of the chat lies below than fits under the dock. */
  readonly raised: boolean;
  /** An empty row at the dock's top that the chat may show through, once nothing is over it. */
  readonly spare?: { readonly room: number; readonly above: SharedValue<number> };
  /** Its height from the dock's foot, where panels in the same dock float clear of it. */
  readonly height?: number;
}) {
  const { rgb } = useChatGround();
  const { raised, spare } = props;
  const room = spare?.room ?? 0;
  const above = spare?.above;
  const gradient = `linear-gradient(to bottom, ${FADE_STOPS.map(
    ([at, alpha]) => `rgba(${rgb}, ${alpha}) ${at * 100}%`,
  ).join(", ")})`;
  const lift = useDerivedValue(() => withTiming(raised ? 1 : 0, GLIDE));
  const drop = useDerivedValue(() =>
    withTiming(above !== undefined && above.get() < 1 ? room : 0, GLIDE),
  );
  const scrolled = useAnimatedStyle(() => ({ opacity: lift.get() }));
  const place = useAnimatedStyle(() => ({ transform: [{ translateY: drop.get() }] }));
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.ground,
        place,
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
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  // Past the dock's own sides too: beside the Duo's bar the chat reaches further than the card.
  ground: { position: "absolute", top: 0, left: -100, right: -100, bottom: -UNDER_KEYBOARD },
  fade: { position: "absolute", left: 0, right: 0 },
});
