import {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

/** Apple-HIG decelerating ease-out curve for micro-interactions and cross-fades. */
export const MATTER_EASE_OUT = Easing.out(Easing.cubic);

/**
 * Taps, folds and expands, as SwiftUI's `.smooth`: one critically damped spring whatever the
 * distance. Reanimated's `duration` is perceptual; it settles in 1.5 times that, on wall time.
 */
export const MATTER_SPRING = {
  duration: 350,
  dampingRatio: 1,
  reduceMotion: ReduceMotion.Never,
} as const;

/** After a flick or drag release only, so the release velocity carries through. */
export const MATTER_MOMENTUM_SPRING = {
  duration: 350,
  dampingRatio: 0.8,
  reduceMotion: ReduceMotion.Never,
} as const;

/**
 * The same spring for something small and near: a selection's platter, a glyph that turns, a chip.
 * The Mac's folds too run at about two thirds of a page's pace.
 */
export const MATTER_QUICK_SPRING = {
  duration: 240,
  dampingRatio: 1,
  reduceMotion: ReduceMotion.Never,
} as const;

export const MATTER_PILL_SPRING = MATTER_QUICK_SPRING;

/** Reduce Motion swaps every spring for this cross-fade. */
export const MATTER_REDUCED_FADE_MS = 200;

/** Canonical Reduce Motion timing configuration: 200ms ease-out cross-fade, never snapped to 0ms. */
export const MATTER_REDUCED_TIMING = {
  duration: MATTER_REDUCED_FADE_MS,
  easing: MATTER_EASE_OUT,
  reduceMotion: ReduceMotion.Never,
} as const;

const PRESS_IN_TIMING = {
  duration: 100,
  easing: MATTER_EASE_OUT,
  reduceMotion: ReduceMotion.Never,
} as const;

/** What appears, leaves or swaps in place without travelling. */
export const MATTER_FADE = {
  duration: 160,
  easing: MATTER_EASE_OUT,
  reduceMotion: ReduceMotion.Never,
} as const;

export interface PressScaleOptions {
  /** Target scale while pressed (default 0.965). */
  readonly scale?: number;
  /** Target opacity while pressed under Reduce Motion (default 0.72). */
  readonly reducedOpacity?: number;
  /** Disables custom press animation (e.g., disabled control or iOS 26 interactive GlassControl). */
  readonly disabled?: boolean;
}

/**
 * Shared tactile press response: subtle scale down (`100ms ease-out`) and crisp release (`160ms
 * ease-out`), falling back to an opacity dim (`0.72`) under Reduce Motion. Pass `disabled: true`
 * when native iOS 26 `GlassControl` handles `isInteractive` touch response.
 */
export function usePressScale(options?: PressScaleOptions) {
  const reduced = useReducedMotion();
  const targetScale = options?.scale ?? 0.965;
  const targetOpacity = options?.reducedOpacity ?? 0.72;
  const disabled = options?.disabled === true;
  const pressed = useSharedValue(0);

  const onPressIn = () => {
    if (disabled) return;
    pressed.set(withTiming(1, PRESS_IN_TIMING));
  };

  const onPressOut = () => {
    if (pressed.get() === 0) return;
    pressed.set(withTiming(0, MATTER_FADE));
  };

  const style = useAnimatedStyle(() => {
    const t = pressed.get();
    if (disabled || t === 0) {
      return { opacity: 1, transform: [{ scale: 1 }] };
    }
    if (reduced) {
      return { opacity: 1 - (1 - targetOpacity) * t, transform: [{ scale: 1 }] };
    }
    return { opacity: 1, transform: [{ scale: 1 - (1 - targetScale) * t }] };
  });

  return { onPressIn, onPressOut, style };
}
