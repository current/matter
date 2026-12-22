import { useGT } from "gt-react-native";
import { use, useEffect, useState } from "react";
import { Pressable, StyleSheet, type StyleProp, type ViewStyle } from "react-native";
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../../../native/native-glass";
import { GlassControl } from "../ui/GlassMaterial";
import { GlassOpaqueContext } from "../ui/GlassSurface";
import { tapHaptic } from "../ui/haptics";
import { MSymbol } from "../ui/MSymbol";
import { MatterSpace } from "../ui/tokens";
import { MATTER_REDUCED_FADE_MS, MATTER_SPRING, useMatterMotion } from "./chatMotion";

const COMPACT_DISC = 33;

const JUMP_EASE = Easing.out(Easing.cubic);

/**
 * Shown once the reader is more than a screen above the newest message. It springs in from 0.9
 * and fades away at the end; under Reduce Motion it only fades. It rests while it is still.
 */
export function JumpToLatestButton(props: {
  readonly visible: boolean;
  readonly onPress: () => void;
  /** The small chevron disc of a bot's chat on the flat Duo; its target keeps 44pt. */
  readonly compact?: boolean;
  readonly style?: StyleProp<ViewStyle>;
}) {
  const gt = useGT();
  const { reduced } = useMatterMotion();
  const { visible } = props;
  const size = props.compact ? COMPACT_DISC : MatterSpace.hit;
  const frame = { width: size, height: size };
  const parentOpaque = use(GlassOpaqueContext);
  const [mounted, setMounted] = useState(visible);
  const [glassOpaque, setGlassOpaque] = useState(visible);
  if (visible && !mounted) setMounted(true);
  if (!visible && glassOpaque) setGlassOpaque(false);

  const opacity = useSharedValue(visible ? 1 : 0);
  const scale = useSharedValue(visible || reduced ? 1 : 0.9);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives visibility opacity and scale transitions when visible changes
  useEffect(() => {
    if (!mounted && !visible) return;
    opacity.set(
      withTiming(
        visible ? 1 : 0,
        {
          duration: MATTER_REDUCED_FADE_MS,
          easing: JUMP_EASE,
          reduceMotion: ReduceMotion.Never,
        },
        (finished) => {
          "worklet";
          if (!finished) return;
          if (visible) scheduleOnRN(setGlassOpaque, true);
          else scheduleOnRN(setMounted, false);
        },
      ),
    );
    scale.set(
      reduced
        ? 1
        : withSpring(visible ? 1 : 0.9, { ...MATTER_SPRING, reduceMotion: ReduceMotion.Never }),
    );
  }, [mounted, opacity, reduced, scale, visible]);

  const presence = useAnimatedStyle(() => ({
    opacity: opacity.get(),
    transform: [{ scale: scale.get() }],
  }));

  return (
    <Animated.View pointerEvents={visible ? "auto" : "none"} style={[frame, props.style, presence]}>
      {mounted ? (
        <GlassOpaqueContext value={parentOpaque && glassOpaque}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Jump to latest message`}
            accessibilityElementsHidden={!visible}
            importantForAccessibility={visible ? "yes" : "no-hide-descendants"}
            hitSlop={(MatterSpace.hit - size) / 2}
            onPress={() => {
              tapHaptic();
              props.onPress();
            }}
            style={({ pressed }) =>
              !NATIVE_LIQUID_GLASS_SUPPORTED && pressed ? styles.pressed : null
            }
          >
            <GlassControl radius={size / 2} style={[styles.circle, frame]}>
              <MSymbol
                name={props.compact ? "chevron.down" : "arrow.down"}
                size={props.compact ? 13 : 17}
                weight="semibold"
                color="label"
              />
            </GlassControl>
          </Pressable>
        </GlassOpaqueContext>
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  circle: {
    alignItems: "center",
    justifyContent: "center",
  },
  pressed: { opacity: 0.7 },
});
