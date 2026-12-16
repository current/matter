import { useState, type ReactNode } from "react";
import type { LayoutChangeEvent, StyleProp, ViewStyle } from "react-native";
import Animated, {
  useAnimatedReaction,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { animateComposerValue } from "./composerMotion";

/**
 * Opens and closes its content by animating its own height frame by frame: the chat measures the
 * composer for the transcript's inset, so a row appearing at full height at once would jump it.
 * Content shown at mount appears at once; the fold unmounts its content once closed.
 */
export function ComposerFold(props: {
  readonly open: boolean;
  readonly children: ReactNode;
  /** UIKit can skip glass effects mounted under a fading ancestor. */
  readonly fade?: boolean;
  readonly anchor?: "top" | "bottom";
  readonly style?: StyleProp<ViewStyle>;
}) {
  const reduced = useReducedMotion();
  const [mounted, setMounted] = useState(props.open);
  const [mountedOpen] = useState(props.open);
  if (props.open && !mounted) setMounted(true);
  const measured = useSharedValue(-1);
  const height = useSharedValue(0);
  const settled = useSharedValue(false);
  const open = props.open;

  useAnimatedReaction(
    () => (measured.value < 0 ? -1 : open ? measured.value : 0),
    (target, previous) => {
      if (target < 0 || target === previous) return;
      if (!settled.value) {
        settled.value = true;
        if (mountedOpen && open) {
          height.value = target;
          return;
        }
      }
      height.value = animateComposerValue(target, reduced, (finished) => {
        if (finished && target === 0) scheduleOnRN(setMounted, false);
      });
    },
    [open, reduced, mountedOpen],
  );

  const fade = props.fade ?? true;
  const outer = useAnimatedStyle(() => {
    const full = measured.value > 0 ? measured.value : 1;
    return {
      height: height.value,
      opacity: fade ? Math.min(1, height.value / full) : 1,
    };
  });

  if (!mounted) return null;
  const measure = (event: LayoutChangeEvent) => {
    measured.set(event.nativeEvent.layout.height);
  };
  return (
    <Animated.View
      style={[outer, { overflow: "hidden" }]}
      accessibilityElementsHidden={!props.open}
      importantForAccessibility={props.open ? "auto" : "no-hide-descendants"}
      pointerEvents={props.open ? "box-none" : "none"}
    >
      <Animated.View
        onLayout={measure}
        style={[
          { position: "absolute", left: 0, right: 0 },
          props.anchor === "top" ? { top: 0 } : { bottom: 0 },
          props.style,
        ]}
      >
        {props.children}
      </Animated.View>
    </Animated.View>
  );
}
