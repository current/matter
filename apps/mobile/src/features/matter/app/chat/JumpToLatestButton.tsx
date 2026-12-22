import { useJumpLabel } from "./useJumpLabel";
import type { ChatScrollState } from "@t3tools/client-runtime/matter/chat-scroll";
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
import { MText } from "../ui/MText";
import { MSymbol } from "../ui/MSymbol";
import { MatterSpace } from "../ui/tokens";
import { MATTER_REDUCED_FADE_MS, MATTER_SPRING, useMatterMotion } from "./chatMotion";

const COMPACT_DISC = 33;

const JUMP_EASE = Easing.out(Easing.cubic);

export function JumpToLatestButton(props: {
  readonly pill: ChatScrollState["pill"];
  readonly onPress: () => void;
  /** Compact Duo controls still have a 44pt hit target. */
  readonly compact?: boolean;
  readonly style?: StyleProp<ViewStyle>;
}) {
  const { reduced } = useMatterMotion();
  const visible = props.pill !== null;
  const label = useJumpLabel(props.pill);
  const size = props.compact ? COMPACT_DISC : MatterSpace.hit;
  const frame = { minWidth: size, height: size };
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
            accessibilityLabel={label}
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
              <MText variant="footnote" weight="600">
                {label}
              </MText>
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
    flexDirection: "row",
    gap: 6,
    paddingHorizontal: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  pressed: { opacity: 0.7 },
});
