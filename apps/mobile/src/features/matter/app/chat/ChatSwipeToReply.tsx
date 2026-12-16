import type { ReactNode } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  ReduceMotion,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import { tapHaptic } from "../ui/haptics";
import { MSymbol } from "../ui/MSymbol";
import { MatterColors } from "../ui/tokens";
import { swipeReplyArmed, swipeReplyOffset, swipeReplyProgress } from "./chatFocusedReplyLogic";
import { MATTER_REDUCED_FADE_MS, MATTER_SPRING, useMatterMotion } from "./chatMotion";

const BADGE_SIZE = 32;

function makeSwipeReplyPan(params: {
  readonly enabled: boolean;
  readonly reduced: boolean;
  readonly dragX: SharedValue<number>;
  readonly armed: SharedValue<boolean>;
  readonly onReply: () => void;
}) {
  const { enabled, reduced, dragX, armed, onReply } = params;
  return Gesture.Pan()
    .enabled(enabled)
    .activeOffsetX(14)
    .failOffsetX(-10)
    .failOffsetY([-12, 12])
    .onUpdate((event) => {
      dragX.set(event.translationX);
      const nextArmed = swipeReplyArmed(event.translationX);
      if (nextArmed && !armed.get()) {
        armed.set(true);
        runOnJS(tapHaptic)();
      } else if (!nextArmed && armed.get()) {
        armed.set(false);
      }
    })
    .onEnd(() => {
      if (armed.get()) {
        runOnJS(onReply)();
      }
    })
    .onFinalize(() => {
      armed.set(false);
      dragX.set(
        reduced
          ? withTiming(0, { duration: MATTER_REDUCED_FADE_MS, reduceMotion: ReduceMotion.Never })
          : withSpring(0, { ...MATTER_SPRING, reduceMotion: ReduceMotion.Never }),
      );
    });
}

/**
 * Swipe right on a message to enter focused reply mode, as in iOS Messages.
 * Reveals a solid reply glyph badge on the leading edge and fires a haptic at the commit point.
 */
export function ChatSwipeToReply(props: {
  readonly enabled: boolean;
  readonly onReply: () => void;
  readonly align?: "leading" | "trailing";
  readonly style?: StyleProp<ViewStyle>;
  readonly children: ReactNode;
}) {
  const { enabled, onReply } = props;
  const { reduced } = useMatterMotion();
  const dragX = useSharedValue(0);
  const armed = useSharedValue(false);

  const pan = makeSwipeReplyPan({ enabled, reduced, dragX, armed, onReply });

  const contentStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: swipeReplyOffset(dragX.get()) }],
  }));

  const badgeStyle = useAnimatedStyle(() => {
    const progress = swipeReplyProgress(dragX.get());
    const scale = progress === 0 ? 0.4 : 0.65 + 0.35 * progress + (armed.get() ? 0.1 : 0);
    return {
      opacity: progress,
      transform: [{ translateX: Math.min(8, swipeReplyOffset(dragX.get()) * 0.2) }, { scale }],
    };
  });

  if (!enabled) return <>{props.children}</>;

  return (
    <GestureDetector gesture={pan}>
      <View style={[styles.container, props.style]}>
        <Animated.View pointerEvents="none" style={[styles.badge, badgeStyle]}>
          <MSymbol name="arrowshape.turn.up.left.fill" size={14} weight="semibold" color="label" />
        </Animated.View>
        <Animated.View
          style={[
            styles.content,
            props.align === "trailing" ? styles.alignTrailing : null,
            contentStyle,
          ]}
        >
          {props.children}
        </Animated.View>
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  container: { position: "relative", justifyContent: "center", width: "100%" },
  content: { width: "100%" },
  alignTrailing: { alignItems: "flex-end" },
  badge: {
    position: "absolute",
    left: 0,
    width: BADGE_SIZE,
    height: BADGE_SIZE,
    borderRadius: BADGE_SIZE / 2,
    backgroundColor: MatterColors.secondaryFill,
    alignItems: "center",
    justifyContent: "center",
  },
});
