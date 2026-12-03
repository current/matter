import {
  Easing,
  ReduceMotion,
  useReducedMotion,
  withSpring,
  withTiming,
} from "react-native-reanimated";

/**
 * The chat's motion constants (spec §3). Kept here until the lead promotes them to `ui/motion.ts`;
 * nothing else in the app should invent its own durations.
 */
export const MATTER_SPRING = { duration: 350, dampingRatio: 1 } as const;
/** After a flick or drag release only, so the release velocity carries through. */
export const MATTER_MOMENTUM_SPRING = { duration: 350, dampingRatio: 0.8 } as const;
/** Reduce Motion swaps every spring for this cross-fade. */
export const MATTER_REDUCED_FADE_MS = 200;
/** An assistant message fades in where it lands; it never slides. */
export const MATTER_ASSISTANT_FADE = {
  duration: 180,
  easing: Easing.out(Easing.quad),
  reduceMotion: ReduceMotion.Never,
} as const;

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
