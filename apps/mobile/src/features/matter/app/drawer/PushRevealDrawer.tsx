import { useState, type ReactNode } from "react";
import { Keyboard, Platform, Pressable, StyleSheet, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  makeMutable,
  runOnJS,
  useAnimatedStyle,
  useDerivedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { displayCornerRadius } from "../home/homeLayout";
import { useShellPalette } from "../navigation/shellPalette";
import {
  DRAWER_REDUCED_TIMING,
  drawerDragOffset,
  drawerReleaseSpring,
  drawerSettlesOpen,
} from "./drawerMotion";
import type { DrawerMotion } from "./useDrawerMotion";

/** How far behind the page the drawer starts, so it drifts in a little slower than the page. */
const PARALLAX = 0.12;

/**
 * Sleeve's push-reveal: the page slides aside on a drag or the menu button and the drawer lies
 * beneath it. The drag follows the finger 1:1 from wherever the page is, even mid-animation, and
 * the release springs on with the finger's speed. While the drawer shows, the strip of page left
 * on screen closes it on a tap or a drag.
 */
export function PushRevealDrawer(props: {
  readonly motion: DrawerMotion;
  readonly drawer: ReactNode;
  readonly children: ReactNode;
  readonly closeLabel: string;
}) {
  const { offset, width, reducedMotion, revealed, close } = props.motion;
  const palette = useShellPalette();
  const insets = useSafeAreaInsets();
  const radius = displayCornerRadius(insets.top, Platform.OS === "ios" && Platform.isPad);
  // The pan is made once; what it reads that can change (rotation, Reduce Motion) it reads here.
  const travel = useDerivedValue(() => width);
  const reduced = useDerivedValue(() => reducedMotion);
  const [pan] = useState(() => {
    const start = makeMutable(0);
    const settle = (open: boolean, velocity: number) => {
      "worklet";
      const target = open ? travel.get() : 0;
      offset.set(
        reduced.get()
          ? withTiming(target, DRAWER_REDUCED_TIMING)
          : withSpring(target, drawerReleaseSpring(open, velocity)),
      );
    };
    return Gesture.Pan()
      .activeOffsetX([-10, 10])
      .failOffsetY([-14, 14])
      .onBegin(() => {
        cancelAnimation(offset);
      })
      .onStart(() => {
        start.set(offset.get());
        runOnJS(Keyboard.dismiss)();
      })
      .onUpdate((event) => {
        offset.set(drawerDragOffset(start.get() + event.translationX, travel.get()));
      })
      .onEnd((event) => {
        settle(drawerSettlesOpen(offset.get(), event.velocityX, travel.get()), event.velocityX);
      })
      .onFinalize((_event, success) => {
        // A touch that caught the drawer mid-way but never dragged lets it finish settling.
        const at = offset.get();
        if (!success && at > 0 && at < travel.get()) {
          settle(drawerSettlesOpen(at, 0, travel.get()), 0);
        }
      });
  });

  const drawerStyle = useAnimatedStyle(() => {
    const progress = Math.min(1, offset.get() / width);
    return {
      opacity: reducedMotion ? progress : offset.get() > 0 ? 1 : 0,
      transform: [{ translateX: reducedMotion ? 0 : (progress - 1) * width * PARALLAX }],
    };
  });
  const pageStyle = useAnimatedStyle(() => ({ transform: [{ translateX: offset.get() }] }));
  const edgeStyle = useAnimatedStyle(() => ({ opacity: offset.get() > 0 ? 1 : 0 }));

  return (
    <View style={[styles.fill, { backgroundColor: palette.drawer }]}>
      <Animated.View
        style={[styles.drawer, { width }, drawerStyle]}
        accessibilityElementsHidden={!revealed}
        importantForAccessibility={revealed ? "auto" : "no-hide-descendants"}
        onAccessibilityEscape={close}
      >
        {props.drawer}
      </Animated.View>
      <GestureDetector gesture={pan}>
        <Animated.View
          style={[
            styles.fill,
            { borderRadius: radius, boxShadow: palette.pageShadow },
            styles.continuous,
            pageStyle,
          ]}
        >
          <View
            style={[
              styles.fill,
              styles.clip,
              styles.continuous,
              { borderRadius: radius, backgroundColor: palette.ground },
            ]}
            accessibilityElementsHidden={revealed}
            importantForAccessibility={revealed ? "no-hide-descendants" : "auto"}
          >
            {props.children}
          </View>
          <Animated.View
            pointerEvents="none"
            style={[
              styles.edge,
              { top: radius, bottom: radius, backgroundColor: palette.pageEdge },
              edgeStyle,
            ]}
          />
          {revealed ? (
            // A drag here becomes the pan, which cancels this press.
            <Pressable
              style={StyleSheet.absoluteFill}
              accessibilityRole="button"
              accessibilityLabel={props.closeLabel}
              onPress={close}
            />
          ) : null}
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  drawer: { position: "absolute", top: 0, bottom: 0, left: 0 },
  clip: { overflow: "hidden" },
  continuous: { borderCurve: "continuous" },
  edge: { position: "absolute", left: 0, width: StyleSheet.hairlineWidth },
});
