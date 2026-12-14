import { useLayoutEffect } from "react";
import { StyleSheet, useWindowDimensions } from "react-native";
import Animated, {
  ReduceMotion,
  runOnUI,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";

import { useMatterTextScale } from "../../kit/useMatterTextScale";
import { MSymbol } from "../ui/MSymbol";
import { afterCommitMount } from "./ChatMotionHeight";
import { MATTER_SPRING, useMatterMotion } from "./chatMotion";

/**
 * A disclosure chevron that turns when its fold opens; it rests the rest of the time. It turns
 * once the commit has mounted, with the fold's rows, not as the header renders.
 */
export function DisclosureChevron(props: { readonly open: boolean }) {
  const { reduced } = useMatterMotion();
  const size = 12 * useMatterTextScale();
  const { open } = props;
  const angle = useSharedValue(open ? 90 : 0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the native turn on the UI frame the fold's rows start
  useLayoutEffect(() => {
    afterCommitMount(() =>
      runOnUI((to: number) => {
        "worklet";
        if (angle.get() === to) return;
        angle.set(
          reduced ? to : withSpring(to, { ...MATTER_SPRING, reduceMotion: ReduceMotion.Never }),
        );
      })(open ? 90 : 0),
    );
  }, [open, reduced, angle]);
  const turn = useAnimatedStyle(() => ({ transform: [{ rotate: `${angle.get()}deg` }] }));
  return (
    <Animated.View style={[styles.chevron, { width: size, height: size }, turn]}>
      <MSymbol name="chevron.right" size={size} weight="semibold" color="tertiaryLabel" />
    </Animated.View>
  );
}

/** One line, until accessibility text sizes, where a one-line label would keep only a word or two. */
export function useAccessibilityLines(): number {
  return useWindowDimensions().fontScale >= 1.6 ? 3 : 1;
}

const styles = StyleSheet.create({
  chevron: { alignItems: "center", justifyContent: "center" },
});
