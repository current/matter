import { useState, type ReactNode } from "react";
import { Keyboard, Platform, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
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
import { MatterSpace } from "../ui/tokens";
import {
  DRAWER_REDUCED_TIMING,
  drawerDragOffset,
  drawerReleaseSpring,
  drawerSettlesOpen,
} from "./drawerMotion";
import type { DrawerMotion } from "./useDrawerMotion";

const dismissKeyboard = () => Keyboard.dismiss();

/**
 * Sleeve's push-reveal: the page slides aside over the drawer beneath it, following a drag 1:1
 * and springing on with the finger's speed. The strip of page left on screen closes it. Only
 * pages that `dragOpens` open it with a drag, so the others keep their horizontal gestures.
 */
export function PushRevealDrawer(props: {
  readonly motion: DrawerMotion;
  readonly drawer: ReactNode;
  readonly children: ReactNode;
  readonly closeLabel: string;
  readonly dragOpens: boolean;
}) {
  const { offset, width, reducedMotion, revealed, close } = props.motion;
  const palette = useShellPalette();
  const insets = useSafeAreaInsets();
  const pageWidth = useWindowDimensions().width;
  const radius = displayCornerRadius(insets.top, Platform.OS === "ios" && Platform.isPad);
  // The pan is made once; what it reads that can change (rotation, Reduce Motion) it reads here.
  const travel = useDerivedValue(() => width);
  const reduced = useDerivedValue(() => reducedMotion);
  const opensOnDrag = props.dragOpens;
  const dragOpens = useDerivedValue(() => opensOnDrag);
  const [pan] = useState(() => {
    const start = makeMutable(0);
    const caught = makeMutable(false);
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
      .onTouchesDown((_event, manager) => {
        if (!dragOpens.get() && offset.get() <= 0) manager.fail();
      })
      .onBegin(() => {
        const at = offset.get();
        caught.set(at > 0 && at < travel.get());
        cancelAnimation(offset);
      })
      .onStart(() => {
        start.set(offset.get());
        runOnJS(dismissKeyboard)();
      })
      .onUpdate((event) => {
        offset.set(drawerDragOffset(start.get() + event.translationX, travel.get()));
      })
      .onEnd((event) => {
        settle(drawerSettlesOpen(offset.get(), event.velocityX, travel.get()), event.velocityX);
      })
      .onFinalize((_event, success) => {
        // A touch that caught the drawer mid-way but never dragged lets it finish settling. A tap
        // on a settled drawer leaves it to the tap, which may have started closing it.
        if (!success && caught.get()) {
          settle(drawerSettlesOpen(offset.get(), 0, travel.get()), 0);
        }
      });
  });

  // The drawer lies still beneath the page; under Reduce Motion it fades in as the page slides.
  const drawerStyle = useAnimatedStyle(() => ({
    opacity: reducedMotion ? Math.min(1, offset.get() / width) : offset.get() > 0 ? 1 : 0,
  }));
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
            pointerEvents={revealed ? "none" : "auto"}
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
            // The strip of page left on screen. A drag here becomes the pan, which cancels this
            // press; VoiceOver activates it at its centre, so it must not reach off screen.
            <Pressable
              style={[styles.strip, { width: Math.max(MatterSpace.hit, pageWidth - width) }]}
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
  strip: { position: "absolute", top: 0, bottom: 0, left: 0 },
});
