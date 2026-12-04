import { useEffect, useRef, useState } from "react";
import { KeyboardController } from "react-native-keyboard-controller";
import {
  runOnJS,
  useAnimatedReaction,
  useReducedMotion,
  withSpring,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { runOnUISync } from "react-native-worklets";

import { withSteadyClock } from "../ui/steadyClock";

import { DRAWER_REDUCED_TIMING, DRAWER_TAP_SPRING } from "./drawerMotion";

/** The tap's spring to `target`, on a steady clock: a page mounting as it starts waits it out. */
function tapSettle(target: number, reducedMotion: boolean): number {
  "worklet";
  return withSteadyClock(
    reducedMotion
      ? withTiming(target, DRAWER_REDUCED_TIMING)
      : withSpring(target, DRAWER_TAP_SPRING),
  );
}

export interface DrawerMotion {
  readonly offset: SharedValue<number>;
  readonly width: number;
  readonly reducedMotion: boolean;
  /** Any part of the drawer shows: the page stops taking touches and VoiceOver moves to it. */
  readonly revealed: boolean;
  readonly open: () => void;
  readonly close: () => void;
  /**
   * Closes once the commit in progress has mounted, so the page that slides back is the one it
   * drew. For layout effects: Reanimated's own queue would wait out the JS work after the commit.
   */
  readonly closeAfterMount: () => void;
  readonly toggle: () => void;
}

/** Opens and closes the drawer from buttons; drags drive `offset` directly. */
export function useDrawerMotion(offset: SharedValue<number>, width: number): DrawerMotion {
  const reducedMotion = useReducedMotion();
  const [revealed, setRevealed] = useState(false);
  useAnimatedReaction(
    () => offset.get() > 0.5,
    (now, before) => {
      if (now !== before) runOnJS(setRevealed)(now);
    },
  );
  const openWidth = useRef(width);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds an open drawer at its new width (rotation, text size); the offset lives on the UI thread
  useEffect(() => {
    if (Math.abs(offset.get() - openWidth.current) < 0.5) offset.set(width);
    openWidth.current = width;
  }, [offset, width]);
  const settle = (open: boolean) => {
    const target = open ? width : 0;
    if (open) void KeyboardController.dismiss();
    offset.set(tapSettle(target, reducedMotion));
  };
  return {
    offset,
    width,
    reducedMotion,
    revealed,
    open: () => settle(true),
    close: () => settle(false),
    closeAfterMount: () =>
      runOnUISync(() => {
        "worklet";
        requestAnimationFrame(() => offset.set(tapSettle(0, reducedMotion)));
      }),
    toggle: () => settle(offset.get() < width / 2),
  };
}
