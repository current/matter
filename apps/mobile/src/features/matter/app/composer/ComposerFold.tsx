import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { LayoutChangeEvent, StyleProp, ViewStyle } from "react-native";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  type SharedValue,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { animateComposerValue } from "./composerMotion";

interface FoldDriveState {
  measuredHeight: number;
  settled: boolean;
  lastTarget: number;
}

function driveFold(
  state: FoldDriveState,
  height: SharedValue<number>,
  open: boolean,
  reduced: boolean,
  mountedOpen: boolean,
  onClosed: () => void,
) {
  if (state.measuredHeight < 0) return;
  const target = open ? state.measuredHeight : 0;
  if (target === state.lastTarget) return;
  state.lastTarget = target;
  if (!state.settled) {
    state.settled = true;
    if (mountedOpen && open) {
      height.set(target);
      return;
    }
  }
  height.set(
    animateComposerValue(target, reduced, (finished) => {
      "worklet";
      if (finished && target === 0) scheduleOnRN(onClosed);
    }),
  );
}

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
  /** Holds the fold's height frame by frame, for a caller that moves with it on the UI thread. */
  readonly height?: SharedValue<number>;
}) {
  const reduced = useReducedMotion();
  const [mounted, setMounted] = useState(props.open);
  const [mountedOpen] = useState(props.open);
  if (props.open && !mounted) setMounted(true);
  const measured = useSharedValue(-1);
  const ownHeight = useSharedValue(0);
  const height = props.height ?? ownHeight;
  const drive = useRef<FoldDriveState>({ measuredHeight: -1, settled: false, lastTarget: -1 });
  const open = props.open;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives the fold's animated height directly when open changes
  useLayoutEffect(() => {
    if (!mounted) return;
    driveFold(drive.current, height, open, reduced, mountedOpen, () => setMounted(false));
  }, [height, mounted, mountedOpen, open, reduced]);

  const fade = props.fade ?? true;
  const outer = useAnimatedStyle(() => {
    const full = Math.max(1, measured.get());
    const current = height.get();
    return {
      height: current,
      overflow: current >= full ? "visible" : "hidden",
      opacity: fade ? Math.min(1, current / full) : 1,
    };
  });

  if (!mounted) return null;
  const measure = (event: LayoutChangeEvent) => {
    const next = event.nativeEvent.layout.height;
    drive.current.measuredHeight = next;
    measured.set(next);
    driveFold(drive.current, height, open, reduced, mountedOpen, () => setMounted(false));
  };
  return (
    <Animated.View
      style={outer}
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
