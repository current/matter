import { useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import {
  Easing,
  ReduceMotion,
  useAnimatedReaction,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
} from "react-native-reanimated";

import { GLASS_PLATTER } from "../ui/GlassMaterial";
import { MatterSpace } from "../ui/tokens";

/** The width of the Duo rail's capsules. */
export const RAIL_CAPSULE = MatterSpace.hit + 2 * GLASS_PLATTER.inset;

// Just past the screen's edge, and so far past it that a capsule carried there with the keyboard is
// over the edge in the first third of the way.
const WAITS = 2 * RAIL_CAPSULE;
const LEAVES = 5 * RAIL_CAPSULE;
const ENTER_AFTER_MS = 180;
const ENTER = { duration: 220, easing: Easing.out(Easing.cubic) };

/**
 * How far over the side one of the rail's two capsules stands: the tabs leave as the keyboard comes
 * and its actions follow once they are gone, and back. iOS tells only where the keyboard will end, and
 * UIKit carries a style set at that moment there with it, even while the app is busy: that takes the
 * leaving capsule. The other comes in on its own clock.
 */
export function useRailHandoff(which: "tabs" | "keys", side: "left" | "right") {
  const keyboard = useReanimatedKeyboardAnimation();
  const out = side === "left" ? -1 : 1;
  const x = useSharedValue(which === "tabs" ? 0 : out * WAITS);
  useAnimatedReaction(
    () => keyboard.progress.get() > 0.5 === (which === "keys"),
    (here, was) => {
      if (here === was) return;
      if (was === null || !here) {
        x.set(here ? 0 : out * LEAVES);
        return;
      }
      x.set(
        withSequence(
          withTiming(out * WAITS, { duration: 0 }),
          withDelay(ENTER_AFTER_MS, withTiming(0, ENTER), ReduceMotion.Never),
        ),
      );
    },
  );
  return x;
}
