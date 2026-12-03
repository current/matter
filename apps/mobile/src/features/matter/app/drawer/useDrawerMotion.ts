import { useState } from "react";
import { Keyboard } from "react-native";
import {
  runOnJS,
  useAnimatedReaction,
  useReducedMotion,
  withSpring,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import { DRAWER_REDUCED_TIMING, DRAWER_TAP_SPRING } from "./drawerMotion";

export interface DrawerMotion {
  readonly offset: SharedValue<number>;
  readonly width: number;
  readonly reducedMotion: boolean;
  /** Any part of the drawer shows: the page stops taking touches and VoiceOver moves to it. */
  readonly revealed: boolean;
  readonly open: () => void;
  readonly close: () => void;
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
  const settle = (open: boolean) => {
    const target = open ? width : 0;
    if (open) Keyboard.dismiss();
    offset.set(
      reducedMotion
        ? withTiming(target, DRAWER_REDUCED_TIMING)
        : withSpring(target, DRAWER_TAP_SPRING),
    );
  };
  return {
    offset,
    width,
    reducedMotion,
    revealed,
    open: () => settle(true),
    close: () => settle(false),
    toggle: () => settle(offset.get() < width / 2),
  };
}
