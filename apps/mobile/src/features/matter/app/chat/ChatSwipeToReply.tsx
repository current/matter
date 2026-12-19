import { useMemo, type ReactNode } from "react";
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

import { useStableCallback } from "../../../../lib/useStableCallback";
import { mediumHaptic } from "../ui/haptics";
import { MATTER_MOMENTUM_SPRING, MATTER_REDUCED_TIMING } from "../ui/motion";
import { MSymbol } from "../ui/MSymbol";
import { MatterColors } from "../ui/tokens";
import { swipeReplyNextArmed, swipeReplyOffset, swipeReplyProgress } from "./chatFocusedReplyLogic";
import { useMatterMotion } from "./chatMotion";

const BADGE_SIZE = 32;
const BADGE_POP_SPRING = {
  duration: 180,
  dampingRatio: 0.75,
  reduceMotion: ReduceMotion.Never,
} as const;

function makeSwipeReplyPan(params: {
  readonly enabled: boolean;
  readonly reduced: boolean;
  readonly dragX: SharedValue<number>;
  readonly armed: SharedValue<boolean>;
  readonly badgePop: SharedValue<number>;
  readonly releaseVelocity: SharedValue<number>;
  readonly onReply: () => void;
}) {
  const { enabled, reduced, dragX, armed, badgePop, releaseVelocity, onReply } = params;
  return Gesture.Pan()
    .enabled(enabled)
    .activeOffsetX(14)
    .failOffsetX(-10)
    .failOffsetY([-12, 12])
    .onBegin(() => {
      releaseVelocity.set(0);
    })
    .onUpdate((event) => {
      dragX.set(event.translationX);
      const wasArmed = armed.get();
      const nextArmed = swipeReplyNextArmed(event.translationX, wasArmed);
      if (nextArmed && !wasArmed) {
        armed.set(true);
        if (!reduced) badgePop.set(withSpring(1.12, BADGE_POP_SPRING));
        runOnJS(mediumHaptic)();
      } else if (!nextArmed && wasArmed) {
        armed.set(false);
        if (!reduced) badgePop.set(withSpring(1, BADGE_POP_SPRING));
      }
    })
    .onEnd((event) => {
      releaseVelocity.set(event.velocityX);
      if (armed.get()) {
        runOnJS(onReply)();
      }
    })
    .onFinalize((_event, success) => {
      const velocity = success ? releaseVelocity.get() : 0;
      releaseVelocity.set(0);
      armed.set(false);
      if (!reduced) badgePop.set(withSpring(1, BADGE_POP_SPRING));
      if (dragX.get() !== 0) {
        dragX.set(
          reduced
            ? withTiming(0, MATTER_REDUCED_TIMING)
            : withSpring(0, { ...MATTER_MOMENTUM_SPRING, velocity }),
        );
      }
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
  const { enabled } = props;
  const handleReply = useStableCallback(props.onReply);
  const { reduced } = useMatterMotion();
  const dragX = useSharedValue(0);
  const armed = useSharedValue(false);
  const badgePop = useSharedValue(1);
  const releaseVelocity = useSharedValue(0);

  const pan = useMemo(
    () =>
      makeSwipeReplyPan({
        enabled,
        reduced,
        dragX,
        armed,
        badgePop,
        releaseVelocity,
        onReply: handleReply,
      }),
    [enabled, reduced, dragX, armed, badgePop, releaseVelocity, handleReply],
  );

  const contentStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: swipeReplyOffset(dragX.get()) }],
  }));

  const badgeStyle = useAnimatedStyle(() => {
    const progress = swipeReplyProgress(dragX.get());
    const scale = reduced ? 1 : (0.85 + 0.15 * progress) * badgePop.get();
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
