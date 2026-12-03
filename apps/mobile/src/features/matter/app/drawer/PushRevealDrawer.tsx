import { useState, type ReactNode } from "react";
import {
  Platform,
  Pressable,
  StyleSheet,
  useColorScheme,
  useWindowDimensions,
  View,
} from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import {
  KeyboardController,
  useReanimatedKeyboardAnimation,
} from "react-native-keyboard-controller";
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

const dismissKeyboard = () => void KeyboardController.dismiss();
/** How far in from the leading edge a section's page starts its drag. */
const EDGE_WIDTH = 24;

/**
 * Sleeve's push-reveal: the page slides aside over the drawer, following a drag 1:1 and springing
 * on with its speed. Home opens it with a drag anywhere, a section's first page only from its
 * leading edge (its rows keep their gestures), and never while typing. The strip left on screen
 * and a drag on the drawer close it.
 */
export function PushRevealDrawer(props: {
  readonly motion: DrawerMotion;
  readonly drawer: ReactNode;
  readonly children: ReactNode;
  readonly closeLabel: string;
  readonly dragOpens: "page" | "edge" | "none";
}) {
  const { offset, width, reducedMotion, revealed, close } = props.motion;
  const palette = useShellPalette();
  const insets = useSafeAreaInsets();
  const pageWidth = useWindowDimensions().width;
  // Without a drawer (Tab Bar) the page never moves, so it needs no corners or shadow of its own.
  const radius = props.drawer
    ? displayCornerRadius(insets.top, Platform.OS === "ios" && Platform.isPad)
    : 0;
  // The pan is made once; what it reads that can change (rotation, Reduce Motion) it reads here.
  const travel = useDerivedValue(() => width);
  const reduced = useDerivedValue(() => reducedMotion);
  const opensOnDrag = props.dragOpens;
  const dragOpens = useDerivedValue(() => opensOnDrag);
  const leading = insets.left;
  const leadingInset = useDerivedValue(() => leading);
  const keyboard = useReanimatedKeyboardAnimation();
  const [pans] = useState(() => {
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
    // The page's pan both opens and closes; the drawer's only closes, so it waits for a leftward
    // drag and leaves vertical ones to its list.
    const make = (onDrawer: boolean) =>
      Gesture.Pan()
        .activeOffsetX(onDrawer ? -10 : [-10, 10])
        .failOffsetY([-14, 14])
        .onTouchesDown((event, manager) => {
          if (offset.get() > 0) return;
          const from = dragOpens.get();
          const x = (event.allTouches[0]?.absoluteX ?? 0) - leadingInset.get();
          if (
            onDrawer ||
            from === "none" ||
            (from === "edge" && x > EDGE_WIDTH) ||
            keyboard.progress.get() > 0
          ) {
            manager.fail();
          }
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
    return { page: make(false), drawer: make(true) };
  });

  // The drawer lies still beneath the page; under Reduce Motion it fades in as the page slides.
  const drawerStyle = useAnimatedStyle(() => ({
    opacity: reducedMotion ? Math.min(1, offset.get() / width) : offset.get() > 0 ? 1 : 0,
  }));
  const pageStyle = useAnimatedStyle(() => ({ transform: [{ translateX: offset.get() }] }));
  const edgeStyle = useAnimatedStyle(() => ({ opacity: offset.get() > 0 ? 1 : 0 }));
  // The page dims as it slides aside, so its cut-off edge reads as set back behind the drawer.
  const dim = useColorScheme() === "dark" ? 0.3 : 0.14;
  const scrimStyle = useAnimatedStyle(() => ({
    opacity: (Math.min(offset.get(), width) / width) * dim,
  }));

  return (
    <View style={[styles.fill, { backgroundColor: palette.drawer }]}>
      <GestureDetector gesture={pans.drawer}>
        <Animated.View
          style={[styles.drawer, { width }, drawerStyle]}
          accessibilityElementsHidden={!revealed}
          importantForAccessibility={revealed ? "auto" : "no-hide-descendants"}
          onAccessibilityEscape={close}
        >
          {props.drawer}
        </Animated.View>
      </GestureDetector>
      <GestureDetector gesture={pans.page}>
        <Animated.View
          style={[
            styles.fill,
            { borderRadius: radius, boxShadow: props.drawer ? palette.pageShadow : undefined },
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
            {props.drawer ? (
              <Animated.View pointerEvents="none" style={[styles.scrim, scrimStyle]} />
            ) : null}
          </View>
          {/* The rim follows the page's rounded corners, so it never stops short of them. */}
          <Animated.View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              styles.continuous,
              styles.rim,
              { borderRadius: radius, borderColor: palette.pageEdge },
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
  rim: { borderWidth: StyleSheet.hairlineWidth },
  strip: { position: "absolute", top: 0, bottom: 0, left: 0 },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: "black" },
});
