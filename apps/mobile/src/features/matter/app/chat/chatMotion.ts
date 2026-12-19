import { useReducedMotion, withSpring, withTiming } from "react-native-reanimated";

import {
  MATTER_MOMENTUM_SPRING,
  MATTER_REDUCED_FADE_MS,
  MATTER_REDUCED_TIMING,
  MATTER_SPRING,
} from "../ui/motion";

export { MATTER_MOMENTUM_SPRING, MATTER_REDUCED_FADE_MS, MATTER_SPRING };

/** A load shorter than this shows no spinner; a longer one fades it in. */
export const MATTER_SPINNER_DELAY_MS = 400;
/** Springs to `to`, or fades there over 200ms under Reduce Motion. */
export function matterSpring(to: number, reduced: boolean) {
  "worklet";
  return reduced ? withTiming(to, MATTER_REDUCED_TIMING) : withSpring(to, MATTER_SPRING);
}

/** Whether the user asked for less motion; read once per render. */
export function useMatterMotion() {
  const reduced = useReducedMotion();
  return { reduced };
}
