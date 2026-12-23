import { useMemo, type ReactNode } from "react";
import { I18nManager, StyleSheet, type StyleProp, type ViewStyle } from "react-native";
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
  const dir = I18nManager.isRTL ? -1 : 1;
  return Gesture.Pan()
    .enabled(enabled)
    .activeOffsetX(dir > 0 ? 14 : -14)
    .failOffsetX(dir > 0 ? -10 : 10)
    .failOffsetY([-12, 12])
    .onBegin(() => {
      releaseVelocity.set(0);
    })
    .onUpdate((event) => {
      const travel = event.translationX * dir;
      dragX.set(travel);
      const wasArmed = armed.get();
      const nextArmed = swipeReplyNextArmed(travel, wasArmed);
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
      releaseVelocity.set(event.velocityX * dir);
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

  const dir = I18nManager.isRTL ? -1 : 1;
  const contentStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: dir * swipeReplyOffset(dragX.get()) }],
  }));

  const badgeStyle = useAnimatedStyle(() => {
    const progress = swipeReplyProgress(dragX.get());
    const scale = reduced ? 1 : (0.85 + 0.15 * progress) * badgePop.get();
    const offset = swipeReplyOffset(dragX.get());
    return {
      opacity: progress,
      // The badge rides in the message's own view, so it takes the message's travel back off.
      transform: [{ translateX: dir * (Math.min(8, offset * 0.2) - offset) }, { scale }],
    };
  });

  if (!enabled) return <>{props.children}</>;

  return (
    <GestureDetector gesture={pan}>
      <Animated.View
        style={[
          styles.container,
          props.align === "trailing" ? styles.alignTrailing : null,
          props.style,
          contentStyle,
        ]}
      >
        <Animated.View pointerEvents="none" style={[styles.badge, badgeStyle]}>
          <MSymbol name="arrowshape.turn.up.left.fill" size={14} weight="semibold" color="label" />
        </Animated.View>
        {props.children}
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  container: { position: "relative", justifyContent: "center", width: "100%" },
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
