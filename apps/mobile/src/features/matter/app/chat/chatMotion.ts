import { ReduceMotion, useReducedMotion, withSpring, withTiming } from "react-native-reanimated";

/**
 * The chat's motion constants (spec §3). Kept here until the lead promotes them to `ui/motion.ts`;
 * nothing else in the app should invent its own durations.
 */
/**
 * Taps, folds and expands, as SwiftUI's `.smooth`: one critically damped spring whatever the
 * distance. Reanimated's `duration` is perceptual; it settles in 1.5 times that, on wall time.
 */
export const MATTER_SPRING = { duration: 350, dampingRatio: 1 } as const;
/** After a flick or drag release only, so the release velocity carries through. */
export const MATTER_MOMENTUM_SPRING = { duration: 350, dampingRatio: 0.8 } as const;
/** Reduce Motion swaps every spring for this cross-fade. */
export const MATTER_REDUCED_FADE_MS = 200;
/** A load shorter than this shows no spinner; a longer one fades it in. */
export const MATTER_SPINNER_DELAY_MS = 400;
/** Springs to `to`, or fades there over 200ms under Reduce Motion. */
export function matterSpring(to: number, reduced: boolean) {
  "worklet";
  return reduced
    ? withTiming(to, { duration: MATTER_REDUCED_FADE_MS, reduceMotion: ReduceMotion.Never })
    : withSpring(to, { ...MATTER_SPRING, reduceMotion: ReduceMotion.Never });
}

/** Whether the user asked for less motion; read once per render. */
export function useMatterMotion() {
  const reduced = useReducedMotion();
  return { reduced };
}
