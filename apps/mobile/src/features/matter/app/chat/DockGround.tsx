import { StyleSheet, View } from "react-native";

import { MatterSpace } from "../ui/tokens";
import { useChatGround } from "./chatColors";

/** How softly words end over the ground: less than the gap a dock keeps under the chat's last line. */
const FADE = 14;
/** The jump pill's gap to what it floats over. */
export const JUMP_GAP = 8;
/** The jump pill's place over a dock of its own. By its top: "100%" leaves out the dock's padding. */
export const JUMP_OVER_DOCK = {
  position: "absolute",
  top: -(JUMP_GAP + MatterSpace.hit),
  alignSelf: "center",
} as const;
/** Taller than any composer and the keyboard it rides on. */
const DEPTH = 1600;
const FADE_STOPS = [
  [0, 0],
  [0.25, 0.1],
  [0.5, 0.42],
  [0.75, 0.82],
  [1, 1],
] as const;

/**
 * The page's own ground under a composer: the chat dissolves into it just over the card, and nothing
 * shows under or beside the card, nor through its glass or the keyboard's. The jump pill floats on
 * its own glass, with the chat running on behind it. Behind the capsules that stand right over the
 * card it starts higher, or a sliced line would show in the gap between the two.
 */
export function DockGround(props: {
  /** Its height from the dock's foot, where panels in the same dock float clear of it. */
  readonly height?: number;
  /** The capsules it stands behind: words fade over their height and are gone under them. */
  readonly behind?: number;
}) {
  const { rgb } = useChatGround();
  const { behind } = props;
  return (
    <View
      pointerEvents="none"
      style={[
        styles.ground,
        props.height === undefined ? { top: 0 } : { bottom: props.height - DEPTH },
      ]}
    >
      <View
        style={[
          styles.fade,
          { height: behind ?? FADE, top: behind === undefined ? -FADE : 0 },
          {
            experimental_backgroundImage: `linear-gradient(to bottom, ${FADE_STOPS.map(
              ([at, alpha]) => `rgba(${rgb}, ${alpha}) ${at * 100}%`,
            ).join(", ")})`,
          },
        ]}
      />
      <View
        style={[StyleSheet.absoluteFill, { top: behind ?? 0, backgroundColor: `rgb(${rgb})` }]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  // Past the dock's own sides too: beside the Duo's bar the chat reaches further than the card.
  ground: { position: "absolute", height: DEPTH, left: -100, right: -100 },
  fade: { position: "absolute", left: 0, right: 0 },
});
